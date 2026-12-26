import { listTurns } from "../storage/indexeddb.js";
import { loadExperimentState } from "../experiments/engine.js";
import { loadFormalExperimentState, dispatchLegacyMigrationPlan } from "../experiments/formal-store.js";
import { inspectLegacyExperimentState } from "../experiments/legacy-migration-preview.js";
import { buildLegacyMigrationPlan } from "../experiments/legacy-migration-plan.js";

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}
function control(label, value, ariaLabel) {
  const wrapper = element("label", "experiment-field", label);
  const input = element("input", "chat-input");
  input.value = value;
  input.setAttribute("aria-label", ariaLabel);
  wrapper.append(input);
  return { wrapper, input };
}
function randomId(prefix) {
  if (!globalThis.crypto?.randomUUID) throw new Error("Un générateur d'identifiants sûrs est indisponible.");
  return prefix + "-" + globalThis.crypto.randomUUID();
}
function select(label, ariaLabel, choices) {
  const wrapper = element("label", "experiment-field", label);
  const input = element("select", "chat-profile-select");
  input.setAttribute("aria-label", ariaLabel);
  for (const [value, text] of choices) {
    const option = element("option", "", text);
    option.value = value;
    input.append(option);
  }
  wrapper.append(input);
  return { wrapper, input };
}
function fingerprintTurns(turns) {
  return turns.map(turn => turn.id).filter(Boolean).sort().join("\n");
}

/**
 * Explicit, read-only-first migration workflow. The legacy aggregate is only
 * read through its old storage key; the only write target is the formal store.
 */
export function createLegacyMigrationPanel({ database, productId, getProjectId, getFormalState, refreshProject, run, setStatus }) {
  const panel = element("section", "experiment-panel");
  panel.append(element("h2", "", "Migration de l'historique expérimental"));
  panel.append(element("p", "experiment-empty", "L'historique est d'abord inventorié en lecture seule. Chaque branche et chaque exécution exige une décision explicite ; l'import n'altère jamais la source historique."));
  const analyze = element("button", "button button-secondary", "Analyser l'historique");
  analyze.type = "button";
  const previewArea = element("div", "experiment-list");
  panel.append(analyze, previewArea);
  let context = null;

  function reset() {
    context = null;
    previewArea.replaceChildren();
    analyze.disabled = !getProjectId();
  }
  function reportText(report) {
    const summary = report.summary;
    previewArea.append(element("p", "chat-status",
      report.source.branchCount + " branche(s), " + report.source.runCount + " exécution(s), " +
      summary.blockingIssueCount + " blocage(s), " + summary.warningCount + " avertissement(s)."));
    if (report.issues.length) {
      const issues = element("ul", "experiment-empty");
      for (const issue of report.issues) issues.append(element("li", "", issue.severity.toUpperCase() + " · " + issue.message));
      previewArea.append(issues);
    }
    if (!report.source.branchCount && !report.source.runCount) {
      previewArea.append(element("p", "experiment-empty", "Aucune donnée d'expérimentation historique trouvée dans ce projet."));
      return false;
    }
    if (summary.blockingIssueCount) {
      previewArea.append(element("p", "experiment-error", "L'import est bloqué tant que les problèmes bloquants ne sont pas résolus dans la source."));
      return false;
    }
    return true;
  }
  function renderDecisions() {
    const experiences = getFormalState()?.experiences || [];
    if (!experiences.length) {
      previewArea.append(element("p", "experiment-error", "Créez d'abord une Experience cible. La migration n'en crée jamais implicitement."));
      return;
    }
    const experienceChoice = select("Experience cible", "Experience cible de la migration", [
      ["", "Choisir une Experience…"],
      ...experiences.map(item => [item.id, item.title || item.id])
    ]);
    previewArea.append(experienceChoice.wrapper);
    const branchForms = new Map();
    const runForms = new Map();
    for (const branch of context.report.branches) {
      const card = element("article", "experiment-row");
      const copy = element("div", "experiment-row-copy");
      copy.append(element("strong", "", branch.name || branch.id));
      copy.append(element("small", "", branch.id + " · " + branch.runCount + " exécution(s) · branche " + (branch.active ? "active" : "historique")));
      card.append(copy);
      const status = select("Statut de la WorkSession", "Statut de session pour " + branch.id, [
        ["", "Choisir…"], ["active", "Active"], ["closed", "Clôturée"]
      ]);
      const session = control("Identifiant de WorkSession", randomId("legacy-session"), "Identifiant de WorkSession pour " + branch.id);
      const dataset = control("Identifiant de Dataset", randomId("legacy-dataset"), "Identifiant de Dataset pour " + branch.id);
      const revision = control("Identifiant de révision du Dataset", randomId("legacy-dataset-revision"), "Révision de Dataset pour " + branch.id);
      card.append(status.wrapper, session.wrapper, dataset.wrapper, revision.wrapper);
      branchForms.set(branch.id, { status: status.input, session: session.input, dataset: dataset.input, revision: revision.input });
      for (const legacyRun of context.legacyState.runs.filter(item => item.branchId === branch.id)) {
        const runCard = element("div", "experiment-form");
        runCard.append(element("small", "", "Exécution historique : " + legacyRun.id));
        const decision = select("Décision", "Décision pour l'exécution " + legacyRun.id, [
          ["", "Choisir…"], ["include", "Importer comme élément de Dataset"], ["exclude", "Exclure"]
        ]);
        const reason = element("textarea", "chat-input");
        reason.rows = 2;
        reason.placeholder = "Motif obligatoire si l'exécution est exclue";
        reason.setAttribute("aria-label", "Motif d'exclusion pour " + legacyRun.id);
        runCard.append(decision.wrapper, reason);
        card.append(runCard);
        runForms.set(legacyRun.id, { decision: decision.input, reason });
      }
      previewArea.append(card);
    }
    const build = element("button", "button button-primary", "Construire et vérifier le plan");
    build.type = "button";
    previewArea.append(build);
    build.addEventListener("click", () => run(async () => {
      const branchDecisions = {};
      const runDecisions = {};
      for (const [branchId, fields] of branchForms) {
        if (!fields.status.value || !fields.session.value.trim()) throw new Error("Chaque branche doit avoir un statut et une WorkSession cible.");
        branchDecisions[branchId] = {
          status: fields.status.value,
          workSessionId: fields.session.value.trim(),
          datasetId: fields.dataset.value.trim(),
          datasetRevisionId: fields.revision.value.trim()
        };
      }
      for (const [runId, fields] of runForms) {
        if (!fields.decision.value) throw new Error("Chaque exécution historique doit être incluse ou exclue : " + runId);
        runDecisions[runId] = fields.decision.value === "include"
          ? { action: "include" }
          : { action: "exclude", reason: fields.reason.value.trim() };
      }
      const experienceId = experienceChoice.input.value;
      if (!experienceId) throw new Error("Choisissez une Experience cible existante.");
      const plan = buildLegacyMigrationPlan({
        legacyState: context.legacyState, productId, projectId: context.projectId, experienceId,
        branchDecisions, runDecisions, baseFormalState: getFormalState()
      });
      context.decisions = { branchDecisions, runDecisions, experienceId };
      context.plan = plan;
      previewArea.append(element("p", "chat-status",
        "Plan valide : " + plan.summary.commandsGenerated + " commande(s), " +
        plan.summary.workSessionsCreated + " WorkSession(s), " +
        plan.summary.datasetsCreated + " Dataset(s), " +
        plan.summary.interactionsImported + " exécution(s) importée(s), " +
        plan.summary.interactionsExcluded + " exclue(s)."));
      previewArea.append(element("small", "experiment-empty", "Empreinte source : " + plan.source.fingerprint + " · aucune écriture effectuée."));
      const commit = element("button", "button button-danger", "Confirmer l'import atomique");
      commit.type = "button";
      previewArea.append(commit);
      commit.addEventListener("click", () => run(async () => {
        if (!globalThis.confirm("Confirmer l'import dans le modèle formel ? Les données historiques ne seront pas modifiées.")) return;
        const latestLegacy = await loadExperimentState(database, productId, context.projectId);
        if (JSON.stringify(latestLegacy) !== JSON.stringify(context.legacyState)) throw new Error("La source historique a changé depuis l'inventaire ; relancez l'analyse.");
        const latestTurns = await listTurns(database, productId, context.projectId);
        if (fingerprintTurns(latestTurns) !== context.turnFingerprint) throw new Error("Les tours de conversation ont changé depuis l'inventaire ; relancez l'analyse.");
        const latestFormal = await loadFormalExperimentState(database, productId, context.projectId);
        const verified = buildLegacyMigrationPlan({
          legacyState: latestLegacy, productId, projectId: context.projectId,
          experienceId: context.decisions.experienceId,
          branchDecisions: context.decisions.branchDecisions,
          runDecisions: context.decisions.runDecisions,
          baseFormalState: latestFormal
        });
        if (verified.source.fingerprint !== plan.source.fingerprint) throw new Error("La source historique a changé depuis l'inventaire ; reconstruisez le plan.");
        if (verified.source.baseStateFingerprint !== plan.source.baseStateFingerprint) throw new Error("Le modèle formel a changé depuis le plan ; reconstruisez-le.");
        await dispatchLegacyMigrationPlan(database, productId, context.projectId, plan);
        await refreshProject();
        setStatus("Import historique terminé. La source historique est restée intacte.", "success");
        reset();
      }));
    }));
  }

  analyze.addEventListener("click", () => run(async () => {
    const projectId = getProjectId();
    if (!projectId) throw new Error("Sélectionnez un projet avant d'analyser son historique.");
    const legacyState = await loadExperimentState(database, productId, projectId);
    const turns = await listTurns(database, productId, projectId);
    const report = inspectLegacyExperimentState(legacyState, { turnIds: turns.map(turn => turn.id) });
    context = { projectId, legacyState, turns, turnFingerprint: fingerprintTurns(turns), report, plan: null, decisions: null };
    previewArea.replaceChildren();
    if (reportText(report)) renderDecisions();
  }));
  reset();
  return { element: panel, reset };
}
