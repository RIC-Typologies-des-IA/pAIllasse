import { listProjects, putProject } from "../storage/indexeddb.js";
import { dispatchFormalExperimentCommand, loadFormalExperimentState } from "../experiments/formal-store.js";
import { createProductContext } from "../product-config.js";
import { createDefaultInferenceRegistry } from "../inference/providers/index.js";
import { loadInferenceProfiles, credentialForProfile } from "../inference/profile-store.js";
import { executeExperimentDataset } from "../experiments/run-executor.js";
import { createLegacyMigrationPanel } from "./legacy-migration-panel.js";

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function action(label, onClick, className = "button button-primary") {
  const item = node("button", className, label);
  item.type = "button";
  item.addEventListener("click", onClick);
  return item;
}

function localId() {
  if (!globalThis.crypto?.randomUUID) throw new Error("Un générateur d'identifiants sûrs est indisponible.");
  return globalThis.crypto.randomUUID();
}

export async function renderExperimentsWorkspace({ root, product, storageState, onBack }) {
  if (product.capabilities?.experiments !== true) throw new Error("Les expérimentations ne sont pas activées pour ce produit.");
  if (!storageState?.db) throw new Error("Le stockage du produit est indisponible.");

  const database = storageState.db;
  const productId = product.id;
  const registry = createDefaultInferenceRegistry();
  const inferenceProfiles = await loadInferenceProfiles(database, product);
  let projects = await listProjects(database, productId);
  let selectedProjectId = null;
  let selectedExperienceId = null;
  let formalState = null;
  let busy = false;
  const activeRunControllers = new Map();

  const topbar = node("header", "topbar");
  const brand = node("div", "brand");
  const brandTitle = node("div", "brand-copy", product.identity.title);
  const brandSubtitle = node("p", "brand-subtitle", "Laboratoire IA du RIC");
  brand.append(brandTitle, brandSubtitle);
  topbar.append(brand, action("Retour au chat", onBack, "button button-secondary"));

  const main = node("main", "experiments-workspace");
  main.style.width = "min(1100px, calc(100% - 2rem))";
  main.style.margin = "2rem auto";
  const heading = node("h1", "", "Expérimentations");
  const introduction = node("p", "lead", "Les expériences sont organisées dans un projet explicite. Les conversations et documents personnels existants ne sont pas déplacés.");
  const status = node("p", "chat-status", "");
  status.setAttribute("role", "status");
  const projectPanel = node("section", "experiment-panel");
  const projectHeading = node("h2", "", "Projet");
  const projectSelect = node("select", "chat-profile-select");
  projectSelect.setAttribute("aria-label", "Projet des expériences");
  const projectForm = node("form", "experiment-form");
  const projectName = node("input", "chat-input");
  projectName.type = "text";
  projectName.maxLength = 120;
  projectName.required = true;
  projectName.placeholder = "Nom du nouveau projet";
  projectName.setAttribute("aria-label", "Nom du nouveau projet");
  const projectCreate = node("button", "button button-secondary", "Créer un projet");
  projectCreate.type = "submit";
  projectForm.append(projectName, projectCreate);
  projectPanel.append(projectHeading, projectSelect, projectForm);

  const experiencePanel = node("section", "experiment-panel");
  const experienceHeading = node("h2", "", "Expériences du projet");
  const experienceForm = node("form", "experiment-form");
  const experienceTitle = node("input", "chat-input");
  experienceTitle.type = "text";
  experienceTitle.maxLength = 160;
  experienceTitle.required = true;
  experienceTitle.placeholder = "Titre de l'expérience";
  experienceTitle.setAttribute("aria-label", "Titre de l'expérience");
  const experienceCreate = node("button", "button button-primary", "Créer une expérience");
  experienceCreate.type = "submit";
  experienceForm.append(experienceTitle, experienceCreate);
  const experienceList = node("div", "experiment-list");
  experiencePanel.append(experienceHeading, experienceForm, experienceList);

  const sessionPanel = node("section", "experiment-panel");
  const sessionHeading = node("h2", "", "Sessions de travail");
  const selectedExperienceLabel = node("p", "chat-status", "Sélectionnez une expérience.");
  const sessionCreate = action("Démarrer une session", async () => {
    if (!selectedExperienceId || busy) return;
    await run(async () => {
      const workSessionId = localId();
      await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
        type: "CREATE_WORK_SESSION",
        experienceId: selectedExperienceId,
        workSessionId,
        metadata: { origin: "experiments-workspace" }
      });
      await refreshProject();
      status.textContent = "Session de travail démarrée.";
      status.dataset.kind = "success";
    });
  });
  const sessionList = node("div", "experiment-list");
  sessionPanel.append(sessionHeading, selectedExperienceLabel, sessionCreate, sessionList);

  const configurationPanel = node("section", "experiment-panel");
  const configurationHeading = node("h2", "", "Configurations et variantes");
  const configurationForm = node("form", "experiment-form");
  const configurationName = node("input", "chat-input");
  configurationName.type = "text";
  configurationName.required = true;
  configurationName.maxLength = 120;
  configurationName.placeholder = "Nom de la configuration";
  configurationName.setAttribute("aria-label", "Nom de la configuration");
  const configurationProfile = node("select", "chat-profile-select");
  configurationProfile.setAttribute("aria-label", "Profil d'inférence de la configuration");
  const noProfile = node("option", "", "Sans profil d'inférence");
  noProfile.value = "";
  configurationProfile.append(noProfile);
  for (const profile of inferenceProfiles) {
    const option = node("option", "", (profile.label || profile.id) + " · " + profile.model);
    option.value = profile.id;
    configurationProfile.append(option);
  }
  const configurationPayload = node("textarea", "chat-input");
  configurationPayload.rows = 4;
  configurationPayload.required = true;
  configurationPayload.value = "{\n  \"prompt\": \"\"\n}";
  configurationPayload.setAttribute("aria-label", "Contenu JSON de la configuration");
  const configurationCreate = node("button", "button button-primary", "Créer une configuration");
  configurationCreate.type = "submit";
  configurationForm.append(configurationName, configurationProfile, configurationPayload, configurationCreate);
  const configurationList = node("div", "experiment-list");
  configurationPanel.append(configurationHeading, configurationForm, configurationList);

  const protocolPanel = node("section", "experiment-panel");
  const protocolHeading = node("h2", "", "Protocoles et planification");
  const protocolForm = node("form", "experiment-form");
  const protocolName = node("input", "chat-input");
  protocolName.type = "text";
  protocolName.required = true;
  protocolName.maxLength = 120;
  protocolName.placeholder = "Nom du protocole";
  protocolName.setAttribute("aria-label", "Nom du protocole");
  const protocolDataset = node("select", "chat-profile-select");
  protocolDataset.setAttribute("aria-label", "Révision du Dataset pour le protocole");
  const protocolConfigurations = node("div", "experiment-list");
  const protocolCreate = node("button", "button button-primary", "Créer un protocole");
  protocolCreate.type = "submit";
  protocolForm.append(protocolName, protocolDataset, protocolConfigurations, protocolCreate);
  const protocolList = node("div", "experiment-list");
  const runHeading = node("h3", "", "Runs planifiés");
  const runList = node("div", "experiment-list");
  protocolPanel.append(protocolHeading, protocolForm, protocolList, runHeading, runList);

  const migrationPanel = createLegacyMigrationPanel({
    database, productId,
    getProjectId: () => selectedProjectId,
    getFormalState: () => formalState,
    refreshProject,
    run,
    setStatus: (message, kind = "") => {
      status.textContent = message;
      status.dataset.kind = kind;
    }
  });
  main.append(heading, introduction, status, projectPanel, experiencePanel, sessionPanel, configurationPanel, protocolPanel, migrationPanel.element);

  async function run(operation) {
    if (busy) return;
    busy = true;
    for (const control of [projectSelect, projectName, projectCreate, experienceTitle, experienceCreate, sessionCreate, configurationName, configurationPayload, configurationCreate, protocolName, protocolDataset, protocolCreate]) control.disabled = true;
    try {
      await operation();
    } catch (error) {
      status.textContent = error?.message || String(error);
      status.dataset.kind = "error";
    } finally {
      busy = false;
      for (const control of [projectSelect, projectName, projectCreate, experienceTitle, experienceCreate, configurationName, configurationPayload, configurationCreate, protocolName, protocolDataset, protocolCreate]) control.disabled = false;
      sessionCreate.disabled = !selectedExperienceId;
    }
  }

  function renderProjects() {
    projectSelect.replaceChildren();
    const placeholder = node("option", "", "Choisir un projet");
    placeholder.value = "";
    projectSelect.append(placeholder);
    for (const project of projects) {
      const option = node("option", "", project.name || project.title || project.id);
      option.value = project.id;
      projectSelect.append(option);
    }
    projectSelect.value = selectedProjectId || "";
    const enabled = Boolean(selectedProjectId);
    experiencePanel.hidden = !enabled;
    sessionPanel.hidden = !enabled;
    configurationPanel.hidden = !enabled;
    protocolPanel.hidden = !enabled;
  }

  async function refreshProject() {
    if (!selectedProjectId) return;
    formalState = await loadFormalExperimentState(database, productId, selectedProjectId);
    renderExperiences();
    renderSessions();
    renderConfigurations();
    renderProtocols();
    renderRuns();
  }

  function renderExperiences() {
    experienceList.replaceChildren();
    if (!formalState?.experiences.length) {
      experienceList.append(node("p", "experiment-empty", "Aucune expérience dans ce projet."));
      selectedExperienceId = null;
      selectedExperienceLabel.textContent = "Créez ou sélectionnez une expérience pour démarrer une session.";
      return;
    }
    if (!formalState.experiences.some(item => item.id === selectedExperienceId)) {
      selectedExperienceId = formalState.experiences[0].id;
    }
    for (const experience of formalState.experiences) {
      const revisionCount = formalState.experienceRevisions.filter(item => item.experienceId === experience.id).length;
      const row = node("div", "experiment-row");
      const copy = node("div", "experiment-row-copy");
      copy.append(node("strong", "", experience.title || "Expérience sans titre"));
      copy.append(node("small", "", revisionCount + " révision(s) · " + experience.id));
      const choose = action(experience.id === selectedExperienceId ? "Sélectionnée" : "Ouvrir", () => {
        selectedExperienceId = experience.id;
        renderExperiences();
        renderSessions();
        renderConfigurations();
        renderProtocols();
        renderRuns();
      }, experience.id === selectedExperienceId ? "button button-primary button-small" : "button button-secondary button-small");
      row.append(copy, choose);
      experienceList.append(row);
    }
    const selected = formalState.experiences.find(item => item.id === selectedExperienceId);
    selectedExperienceLabel.textContent = selected ? "Expérience : " + (selected.title || selected.id) : "Sélectionnez une expérience.";
  }

  function renderProtocols() {
    protocolDataset.replaceChildren();
    protocolConfigurations.replaceChildren();
    if (!selectedExperienceId) return;
    const datasets = formalState.datasetRevisions.filter(revision => {
      const dataset = formalState.datasets.find(item => item.id === revision.datasetId);
      return Boolean(dataset);
    });
    if (!datasets.length) {
      const option = node("option", "", "Aucun Dataset disponible");
      option.value = "";
      protocolDataset.append(option);
      protocolDataset.disabled = true;
    } else {
      protocolDataset.disabled = false;
      for (const revision of datasets) {
        const dataset = formalState.datasets.find(item => item.id === revision.datasetId);
        const option = node("option", "", (dataset.name || dataset.id) + " · " + revision.id);
        option.value = revision.id;
        protocolDataset.append(option);
      }
    }
    const revisions = formalState.configurationRevisions.filter(revision => {
      const configuration = formalState.configurations.find(item => item.id === revision.configurationId);
      return configuration?.experienceId === selectedExperienceId;
    });
    if (!revisions.length) {
      protocolConfigurations.append(node("p", "experiment-empty", "Créez au moins une configuration avant le protocole."));
    } else {
      protocolConfigurations.append(node("p", "chat-status", "Sélectionnez les variantes à comparer sur le même Dataset."));
      for (const revision of revisions) {
        const configuration = formalState.configurations.find(item => item.id === revision.configurationId);
        const label = node("label", "experiment-choice");
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.value = revision.id;
        checkbox.checked = true;
        label.append(checkbox, node("span", "", (configuration.name || configuration.id) + " · " + revision.id));
        protocolConfigurations.append(label);
      }
    }
    protocolCreate.disabled = !datasets.length || !revisions.length;
    protocolList.replaceChildren();
    const protocols = formalState.protocols.filter(item => item.experienceId === selectedExperienceId);
    if (!protocols.length) protocolList.append(node("p", "experiment-empty", "Aucun protocole pour cette expérience."));
    for (const protocol of protocols) {
      const revisionsForProtocol = formalState.protocolRevisions.filter(item => item.protocolId === protocol.id);
      for (const revision of revisionsForProtocol) {
        const row = node("div", "experiment-row");
        const copy = node("div", "experiment-row-copy");
        copy.append(node("strong", "", protocol.name || "Protocole sans nom"));
        copy.append(node("small", "", revision.id + " · " + revision.configurationRevisionIds.length + " variante(s) · Dataset " + revision.datasetRevisionId));
        row.append(copy, action("Planifier un batch · " + revision.id, async () => {
          await run(async () => {
            const batchId = localId();
            await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
              type: "PLAN_PROTOCOL_RUNS", batchId, protocolRevisionId: revision.id,
              runs: revision.configurationRevisionIds.map(configurationRevisionId => ({
                runId: localId(), configurationRevisionId,
                effectiveParameters: formalState.configurationRevisions.find(item => item.id === configurationRevisionId)?.content?.parameters || {}
              }))
            });
            await refreshProject();
            status.textContent = "Batch planifié : un Run par variante, sur le Dataset épinglé.";
            status.dataset.kind = "success";
          });
        }, "button button-primary button-small"));
        protocolList.append(row);
      }
    }
  }

  function renderRuns() {
    runList.replaceChildren();
    if (!formalState?.runs.length) { runList.append(node("p", "experiment-empty", "Aucun Run planifié.")); return; }
    const runs = formalState.runs.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    for (const run of runs) {
      const protocol = formalState.protocolRevisions.find(item => item.id === run.protocolRevisionId);
      const configuration = formalState.configurationRevisions.find(item => item.id === run.configurationRevisionId);
      const dataset = formalState.datasetRevisions.find(item => item.id === run.datasetRevisionId);
      const row = node("div", "experiment-row"), copy = node("div", "experiment-row-copy");
      const label = ({ planned: "planifié", running: "en cours", completed: "terminé", failed: "en échec", cancelled: "annulé" })[run.status] || run.status;
      copy.append(node("strong", "", "Run " + label));
      copy.append(node("small", "", run.id + " · configuration " + run.configurationRevisionId + " · Dataset " + run.datasetRevisionId));
      if (run.batchId) copy.append(node("small", "", "Batch " + run.batchId + " · protocole " + (protocol?.id || run.protocolRevisionId)));
      if (dataset) copy.append(node("small", "", (run.results?.length || 0) + "/" + dataset.items.length + " élément(s) checkpointé(s)"));
      if (run.error) copy.append(node("small", "experiment-error", run.error));
      row.append(copy);
      if (run.status === "completed") {
        const evaluations = formalState.evaluations.filter(item => item.runId === run.id);
        copy.append(node("small", "", evaluations.length + " évaluation(s)"));
        const evaluationForm = node("div", "experiment-form");
        const scoreLabel = node("label", "experiment-field", "Note humaine / 5");
        const scoreInput = node("input", "chat-input");
        scoreInput.type = "number"; scoreInput.min = "0"; scoreInput.max = "5"; scoreInput.step = "0.5"; scoreInput.value = "3";
        scoreInput.setAttribute("aria-label", "Note humaine sur 5 pour " + run.id);
        scoreLabel.append(scoreInput);
        const commentInput = node("textarea", "chat-input");
        commentInput.rows = 2; commentInput.placeholder = "Commentaire facultatif";
        commentInput.setAttribute("aria-label", "Commentaire d'évaluation pour " + run.id);
        evaluationForm.append(scoreLabel, commentInput, action("Enregistrer l'évaluation", () => runOperation(async () => {
          const score = Number(scoreInput.value);
          if (!Number.isFinite(score) || score < 0 || score > 5) throw new RangeError("La note doit être comprise entre 0 et 5.");
          await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
            type: "EVALUATE_RUN", runId: run.id, evaluationId: localId(), method: "human",
            value: { score, comment: commentInput.value.trim() }
          });
          await refreshProject();
          status.textContent = "Évaluation enregistrée.";
          status.dataset.kind = "success";
        }), "button button-secondary button-small"));
        row.append(evaluationForm);
      }
      if (run.indeterminateItemIds?.length) {
        copy.append(node("small", "experiment-error", "Résultat(s) incertain(s) : " + run.indeterminateItemIds.join(", ") + ". Aucun nouvel appel ne sera lancé sans autorisation explicite."));
        if (run.status === "failed" && configuration?.content?.inferenceProfile) {
          for (const datasetItemId of run.indeterminateItemIds) {
            row.append(action("Autoriser la relance de " + datasetItemId, () => runOperation(async () => {
              if (!globalThis.confirm("L'appel précédent pour « " + datasetItemId + " » a peut-être été accepté par le fournisseur. Le relancer peut produire une réponse ou une facturation en double. Autoriser explicitement ce risque ?")) return;
              await dispatchFormalExperimentCommand(database, productId, selectedProjectId, { type: "RETRY_RUN_ITEM", runId: run.id, datasetItemId });
              const latest = await loadFormalExperimentState(database, productId, selectedProjectId);
              const updated = latest.runs.find(item => item.id === run.id);
              await refreshProject();
              if (!updated.indeterminateItemIds.length) await executeRun(updated, configuration, dataset, true);
            }), "button button-warning button-small"));
          }
        }
      }
      if (run.status === "planned" && configuration?.content?.inferenceProfile) {
        row.append(action("Exécuter", () => runOperation(() => executeRun(run, configuration, dataset, false)), "button button-primary button-small"));
      } else if (run.status === "failed" && !run.indeterminateItemIds?.length && configuration?.content?.inferenceProfile) {
        row.append(action("Reprendre", () => runOperation(() => executeRun(run, configuration, dataset, true)), "button button-primary button-small"));
      } else if (run.status === "running") {
        const controller = activeRunControllers.get(run.id);
        if (controller) row.append(action("Annuler", () => controller.abort(), "button button-danger button-small"));
        else row.append(action("Récupérer le Run", () => runOperation(async () => {
          if (!globalThis.confirm("Ce Run semble interrompu. Un autre onglet pourrait encore l'exécuter. Le récupérer invalidera son bail d'exécution ; tout appel en cours deviendra incertain. Continuer ?")) return;
          await dispatchFormalExperimentCommand(database, productId, selectedProjectId, { type: "RECOVER_RUN", runId: run.id, executionId: run.executionId, reason: "Récupéré explicitement après interruption du navigateur." });
          const latest = await loadFormalExperimentState(database, productId, selectedProjectId);
          const recovered = latest.runs.find(item => item.id === run.id);
          await refreshProject();
          if (!recovered.indeterminateItemIds.length) await executeRun(recovered, configuration, dataset, true);
        }), "button button-secondary button-small"));
      } else if (run.status === "completed" && run.result?.itemCount !== undefined) row.append(node("small", "", run.result.itemCount + " élément(s) exécuté(s)"));
      else if (run.status === "cancelled" && run.results?.length) row.append(node("small", "", "Résultats partiels conservés ; créer un rejeu pour repartir."));
      runList.append(row);
    }
    const batches = new Map();
    for (const run of runs) {
      if (!run.batchId) continue;
      if (!batches.has(run.batchId)) batches.set(run.batchId, []);
      batches.get(run.batchId).push(run);
    }
    for (const [batchId, batchRuns] of batches) {
      if (batchRuns.length < 2) continue;
      const dataset = formalState.datasetRevisions.find(item => item.id === batchRuns[0].datasetRevisionId);
      if (!dataset) continue;
      const details = node("details", "experiment-comparison");
      details.append(node("summary", "", "Comparer les variantes · " + batchId));
      const table = node("table", "experiment-comparison-table");
      const head = node("thead");
      const header = node("tr");
      for (const label of ["Configuration", "État", ...dataset.items.map(item => item.id)]) header.append(node("th", "", label));
      head.append(header);
      const body = node("tbody");
      for (const run of batchRuns) {
        const row = node("tr");
        row.append(node("th", "", run.configurationRevisionId));
        row.append(node("td", "", run.status));
        for (const item of dataset.items) {
          const result = run.results?.find(entry => entry.datasetItemId === item.id);
          const response = result?.response;
          const output = typeof response?.content === "string" ? response.content : response === undefined ? "—" : JSON.stringify(response);
          row.append(node("td", "", output.length > 600 ? output.slice(0, 597) + "…" : output));
        }
        body.append(row);
      }
      table.append(head, body);
      details.append(table);
      runList.append(details);
    }
  }

  async function executeRun(run, configuration, dataset, resume) {
    const controller = new AbortController();
    const executionId = localId();
    activeRunControllers.set(run.id, controller);
    try {
      await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
        type: resume ? "RESUME_RUN" : "START_RUN", runId: run.id, executionId
      });
      await refreshProject();
      const current = (await loadFormalExperimentState(database, productId, selectedProjectId)).runs.find(item => item.id === run.id);
      const result = await executeExperimentDataset({
        configurationRevision: configuration, datasetRevision: dataset, effectiveParameters: run.effectiveParameters,
        completedItems: current.results || [], executionId,
        inFlightItemId: current.inFlightItemId, indeterminateItemIds: current.indeterminateItemIds || [],
        onItemStart: async datasetItemId => {
          await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
            type: "START_RUN_ITEM", runId: run.id, executionId, datasetItemId
          });
        },
        onItemResult: async item => {
          await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
            type: "APPEND_RUN_RESULT", runId: run.id, executionId, result: item
          });
          await refreshProject();
        },
        registry, resolveCredential: profile => credentialForProfile(database, productId, profile), signal: controller.signal
      });
      await dispatchFormalExperimentCommand(database, productId, selectedProjectId, { type: "FINISH_RUN", runId: run.id, executionId, result });
      status.textContent = "Run terminé : " + result.itemCount + " élément(s) exécuté(s).";
      status.dataset.kind = "success";
    } catch (error) {
      const latest = await loadFormalExperimentState(database, productId, selectedProjectId);
      const current = latest.runs.find(item => item.id === run.id);
      if (current?.status === "running" && current.executionId === executionId) {
        await dispatchFormalExperimentCommand(database, productId, selectedProjectId,
          controller.signal.aborted || error?.name === "AbortError"
            ? { type: "CANCEL_RUN", runId: run.id, executionId }
            : { type: "FAIL_RUN", runId: run.id, executionId, error: error?.message || String(error) });
      }
      const ownsExecution = current?.executionId === executionId;
      const uncertain = current?.indeterminateItemIds?.[0] || (ownsExecution ? current?.inFlightItemId : null);
      status.textContent = uncertain
        ? "Run interrompu : le résultat de « " + uncertain + " » est incertain. Autorisez explicitement sa relance après examen du risque de doublon."
        : current?.status === "running" && current.executionId && current.executionId !== executionId
          ? "Cette exécution a été remplacée par une autre instance ; sa réponse tardive a été écartée."
          : controller.signal.aborted || error?.name === "AbortError"
            ? "Run annulé ; les résultats checkpointés sont conservés."
            : "Run interrompu : " + (error?.message || String(error)) + ". Les résultats checkpointés peuvent être repris.";
      status.dataset.kind = uncertain ? "warning" : controller.signal.aborted || error?.name === "AbortError" ? "success" : "error";
    } finally {
      activeRunControllers.delete(run.id);
      await refreshProject();
    }
  }

  async function runOperation(operation) {
    if (busy) return;
    busy = true;
    try { await operation(); }
    catch (error) { status.textContent = error?.message || String(error); status.dataset.kind = "error"; }
    finally { busy = false; }
  }

  function renderConfigurations() {
    configurationList.replaceChildren();
    if (!selectedExperienceId) {
      configurationList.append(node("p", "experiment-empty", "Sélectionnez une expérience pour gérer ses configurations."));
      return;
    }
    const configurations = formalState.configurations.filter(item => item.experienceId === selectedExperienceId);
    if (!configurations.length) configurationList.append(node("p", "experiment-empty", "Aucune configuration pour cette expérience."));
    for (const configuration of configurations) {
      const row = node("article", "experiment-row");
      const copy = node("div", "experiment-row-copy");
      const revisions = formalState.configurationRevisions.filter(item => item.configurationId === configuration.id);
      copy.append(node("strong", "", configuration.name || "Configuration sans nom"));
      copy.append(node("small", "", revisions.length + " révision(s) · " + configuration.id));
      row.append(copy);
      const variantForm = node("form", "experiment-form");
      const parentSelect = node("select", "chat-profile-select");
      parentSelect.setAttribute("aria-label", "Révision parente pour " + (configuration.name || configuration.id));
      for (const revision of revisions) {
        const option = node("option", "", revision.id);
        option.value = revision.id;
        parentSelect.append(option);
      }
      const variantPayload = node("textarea", "chat-input");
      variantPayload.rows = 4;
      variantPayload.required = true;
      variantPayload.setAttribute("aria-label", "Contenu JSON de la variante pour " + (configuration.name || configuration.id));
      const selectedRevision = revisions.find(item => item.id === configuration.headRevisionId) || revisions[0];
      variantPayload.value = JSON.stringify(selectedRevision?.content ?? {}, null, 2);
      parentSelect.addEventListener("change", () => {
        const parent = revisions.find(item => item.id === parentSelect.value);
        variantPayload.value = JSON.stringify(parent?.content ?? {}, null, 2);
      });
      const variantCreate = node("button", "button button-secondary button-small", "Créer une variante");
      variantCreate.type = "submit";
      variantForm.append(parentSelect, variantPayload, variantCreate);
      variantForm.addEventListener("submit", async event => {
        event.preventDefault();
        let content;
        try { content = JSON.parse(variantPayload.value); }
        catch { status.textContent = "Le contenu de la variante doit être un JSON valide."; status.dataset.kind = "error"; return; }
        await run(async () => {
          const revisionId = localId();
          const parent = revisions.find(item => item.id === parentSelect.value);
          if (!content.inferenceProfile && parent?.content?.inferenceProfile) content.inferenceProfile = structuredClone(parent.content.inferenceProfile);
          await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
            type: "REVISE_CONFIGURATION", configurationId: configuration.id, revisionId,
            parentRevisionId: parentSelect.value, content
          });
          await refreshProject();
          status.textContent = "Variante créée sans modifier les révisions précédentes.";
          status.dataset.kind = "success";
        });
      });
      row.append(variantForm);
      const revisionList = node("div", "experiment-revision-list");
      for (const revision of revisions) {
        revisionList.append(node("small", "", revision.id + (revision.parentRevisionId ? " ← " + revision.parentRevisionId : " · racine")));
      }
      row.append(revisionList);
      configurationList.append(row);
    }
  }

  function renderSessions() {
    sessionList.replaceChildren();
    sessionCreate.disabled = !selectedExperienceId || busy;
    if (!selectedExperienceId) {
      sessionList.append(node("p", "experiment-empty", "Sélectionnez une expérience pour démarrer une session."));
      return;
    }
    const sessions = formalState.workSessions.filter(item => item.experienceId === selectedExperienceId)
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    if (!sessions.length) sessionList.append(node("p", "experiment-empty", "Aucune session de travail pour cette expérience."));
    for (const session of sessions) {
      const row = node("div", "experiment-row");
      const copy = node("div", "experiment-row-copy");
      copy.append(node("strong", "", session.status === "active" ? "Session active" : "Session clôturée"));
      copy.append(node("small", "", session.startedAt + " · " + session.id + " · " + (session.items?.length || 0) + " élément(s) capturé(s)"));
      row.append(copy);
      sessionList.append(row);
      if (session.status === "active") {
        const captureForm = node("form", "experiment-form");
        const payloadInput = node("textarea", "chat-input");
        payloadInput.rows = 3;
        payloadInput.required = true;
        payloadInput.placeholder = '{ "role": "user", "content": "..." }';
        payloadInput.setAttribute("aria-label", "Élément JSON à capturer dans la session");
        const captureButton = node("button", "button button-secondary button-small", "Capturer l'élément");
        captureButton.type = "submit";
        captureForm.append(payloadInput, captureButton);
        captureForm.addEventListener("submit", async event => {
          event.preventDefault();
          let payload;
          try { payload = JSON.parse(payloadInput.value); }
          catch { status.textContent = "Le contenu doit être un JSON valide."; status.dataset.kind = "error"; return; }
          await run(async () => {
            await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
              type: "APPEND_WORK_SESSION_ITEM", workSessionId: session.id,
              itemId: localId(), payload, source: { origin: "experiments-workspace" }
            });
            await refreshProject();
            status.textContent = "Élément capturé dans la session.";
            status.dataset.kind = "success";
          });
        });
        sessionList.append(captureForm);
        sessionList.append(action("Clôturer", async () => {
          await run(async () => {
            await dispatchFormalExperimentCommand(database, productId, selectedProjectId, { type: "CLOSE_WORK_SESSION", workSessionId: session.id });
            await refreshProject();
            status.textContent = "Session clôturée.";
            status.dataset.kind = "success";
          });
        }, "button button-secondary button-small"));
      } else {
        const existingDataset = formalState.datasetRevisions.find(revision => revision.sourceWorkSessionId === session.id);
        if (session.items?.length && !existingDataset) {
          sessionList.append(action("Créer un Dataset depuis cette session", async () => {
            await run(async () => {
              const datasetId = localId();
              await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
                type: "CREATE_DATASET_FROM_WORK_SESSION", workSessionId: session.id,
                datasetId, revisionId: datasetId + ":r1",
                name: "Dataset — " + (formalState.experiences.find(item => item.id === session.experienceId)?.title || session.id)
              });
              await refreshProject();
              status.textContent = "Dataset créé à partir des éléments capturés.";
              status.dataset.kind = "success";
            });
          }, "button button-primary button-small"));
        } else if (existingDataset) {
          sessionList.append(node("p", "experiment-empty", "Dataset créé : " + existingDataset.id));
        }
      }
    }
  }

  configurationForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!selectedExperienceId) return;
    const name = configurationName.value.trim();
    if (!name) return;
    let content;
    try { content = JSON.parse(configurationPayload.value); }
    catch { status.textContent = "Le contenu de la configuration doit être un JSON valide."; status.dataset.kind = "error"; return; }
    await run(async () => {
      const configurationId = localId();
      const revisionId = configurationId + ":r1";
      if (!content || typeof content !== "object" || Array.isArray(content)) throw new TypeError("Le contenu de configuration doit être un objet JSON.");
      const selectedProfile = inferenceProfiles.find(profile => profile.id === configurationProfile.value);
      if (selectedProfile) content.inferenceProfile = structuredClone(selectedProfile);
      const productContext = await createProductContext(product);
      await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
        type: "CREATE_CONFIGURATION", experienceId: selectedExperienceId,
        configurationId, revisionId, name, content, productContext
      });
      configurationName.value = "";
      configurationProfile.value = "";
      configurationPayload.value = "{\n  \"prompt\": \"\"\n}";
      await refreshProject();
      status.textContent = "Configuration créée avec son contexte produit épinglé.";
      status.dataset.kind = "success";
    });
  });

  protocolForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!selectedExperienceId || !protocolDataset.value) return;
    const name = protocolName.value.trim();
    const configurationRevisionIds = [...protocolConfigurations.querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value);
    if (!name || !configurationRevisionIds.length) return;
    await run(async () => {
      const protocolId = localId();
      await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
        type: "CREATE_PROTOCOL", experienceId: selectedExperienceId, protocolId,
        revisionId: protocolId + ":r1", name, configurationRevisionIds,
        datasetRevisionId: protocolDataset.value
      });
      protocolName.value = "";
      await refreshProject();
      status.textContent = "Protocole créé : ses références de configuration et de Dataset sont figées.";
      status.dataset.kind = "success";
    });
  });

  projectSelect.addEventListener("change", async () => {
    selectedProjectId = projectSelect.value || null;
    selectedExperienceId = null;
    migrationPanel.reset();
    status.textContent = "";
    status.dataset.kind = "";
    renderProjects();
    if (selectedProjectId) await run(refreshProject);
  });

  projectForm.addEventListener("submit", async event => {
    event.preventDefault();
    const name = projectName.value.trim();
    if (!name) return;
    await run(async () => {
      const id = localId();
      const now = new Date().toISOString();
      await putProject(database, productId, { id, name, createdAt: now, updatedAt: now });
      projects = await listProjects(database, productId);
      selectedProjectId = id;
      migrationPanel.reset();
      projectName.value = "";
      renderProjects();
      await refreshProject();
      status.textContent = "Projet créé.";
      status.dataset.kind = "success";
    });
  });

  experienceForm.addEventListener("submit", async event => {
    event.preventDefault();
    const title = experienceTitle.value.trim();
    if (!selectedProjectId || !title) return;
    await run(async () => {
      const experienceId = localId();
      await dispatchFormalExperimentCommand(database, productId, selectedProjectId, {
        type: "CREATE_EXPERIENCE",
        experienceId,
        revisionId: experienceId + ":r1",
        title,
        content: { title }
      });
      selectedExperienceId = experienceId;
      experienceTitle.value = "";
      await refreshProject();
      status.textContent = "Expérience créée.";
      status.dataset.kind = "success";
    });
  });

  renderProjects();
  renderSessions();
  renderConfigurations();
  renderProtocols();
  renderRuns();
  root.replaceChildren(topbar, main);
}
