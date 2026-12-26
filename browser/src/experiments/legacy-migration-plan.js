import { applyExperimentCommand, createFormalExperimentState, validateFormalExperimentState } from "./formal-model.js";
import { inspectLegacyExperimentState } from "./legacy-migration-preview.js";

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}

function fingerprint(value) {
  const input = canonical(value);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return "fnv1a32:" + (hash >>> 0).toString(16).padStart(8, "0");
}

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " must be a non-empty string.");
}

function safeId(value, label) {
  requireText(value, label);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value)) throw new TypeError(label + " contains unsupported characters.");
  return value;
}

/**
 * Builds and dry-runs an explicit import plan. The caller must provide an
 * existing Experience, every branch decision, and an include/exclude decision
 * for every legacy run. This function never persists or mutates source data.
 *
 * branchDecisions[branchId] = {
 *   workSessionId, status: "active" | "closed",
 *   datasetId?, datasetRevisionId?
 * }
 * runDecisions[runId] = { action: "include" } | { action: "exclude", reason }
 *
 * Included runs are grouped into a Dataset per closed WorkSession.
 */
export function buildLegacyMigrationPlan({
  legacyState,
  productId,
  projectId,
  experienceId,
  branchDecisions,
  runDecisions,
  baseFormalState,
  at = "2000-01-01T00:00:00.000Z",
  agentId = "legacy-migration"
}) {
  requireText(productId, "productId");
  requireText(projectId, "projectId");
  requireText(experienceId, "experienceId");
  if (!branchDecisions || typeof branchDecisions !== "object" || Array.isArray(branchDecisions)) throw new TypeError("branchDecisions must be an object.");
  if (!runDecisions || typeof runDecisions !== "object" || Array.isArray(runDecisions)) throw new TypeError("runDecisions must be an object.");
  if (!Number.isFinite(Date.parse(at))) throw new TypeError("at must be a valid timestamp.");

  const preview = inspectLegacyExperimentState(legacyState);
  if (preview.summary.blockingIssueCount) throw new Error("Migration plan blocked by " + preview.summary.blockingIssueCount + " blocking source issue(s).");
  const sourceFingerprint = fingerprint(legacyState);
  const batchKey = "legacy-import:" + fingerprint({ productId, projectId, sourceFingerprint });
  const state = createFormalExperimentState(baseFormalState);
  validateFormalExperimentState(state);
  if (!state.experiences.some(item => item.id === experienceId)) throw new Error("The target Experience must already exist; migration never creates one implicitly.");

  const sourceBranches = legacyState.branches || [];
  const sourceRuns = legacyState.runs || [];
  const branchIds = new Set(sourceBranches.map(item => item.id));
  const runIds = new Set(sourceRuns.map(item => item.id));
  for (const id of Object.keys(branchDecisions)) if (!branchIds.has(id)) throw new Error("Decision references an unknown legacy branch: " + id);
  for (const id of Object.keys(runDecisions)) if (!runIds.has(id)) throw new Error("Decision references an unknown legacy run: " + id);

  const commands = [];
  const mapping = { branches: [], runs: [] };
  let candidate = state;
  function add(command) {
    const indexed = {
      ...command,
      at,
      agentId,
      idempotencyKey: batchKey + ":" + commands.length
    };
    candidate = applyExperimentCommand(candidate, indexed);
    commands.push(indexed);
  }

  for (const branch of sourceBranches) {
    const decision = branchDecisions[branch.id];
    if (!decision) throw new Error("Every legacy branch needs an explicit WorkSession decision: " + branch.id);
    safeId(decision.workSessionId, "workSessionId for " + branch.id);
    if (!["active", "closed"].includes(decision.status)) throw new Error("Branch status decision must be active or closed: " + branch.id);
    const branchRuns = sourceRuns.filter(run => run.branchId === branch.id);
    const included = [];
    for (const run of branchRuns) {
      const runDecision = runDecisions[run.id];
      if (!runDecision || !["include", "exclude"].includes(runDecision.action)) {
        throw new Error("Every run needs an explicit include/exclude decision: " + run.id);
      }
      if (runDecision.action === "exclude") {
        requireText(runDecision.reason, "Exclusion reason for " + run.id);
        mapping.runs.push({ sourceId: run.id, action: "excluded", reason: runDecision.reason });
      } else {
        if (decision.status !== "closed") throw new Error("A WorkSession must be explicitly closed before its interactions can be frozen into a Dataset: " + branch.id);
        included.push(run);
      }
    }

    add({
      type: "CREATE_WORK_SESSION",
      experienceId,
      workSessionId: decision.workSessionId,
      metadata: {
        migration: { batchKey, sourceFingerprint, legacyBranchId: branch.id, legacyBranchName: branch.name || "" },
        parentLegacyBranchId: branch.parentBranchId && branch.parentBranchId !== "main" ? branch.parentBranchId : null,
        sourceTurnId: branch.sourceTurnId || null
      },
      provenanceId: decision.workSessionId + ":legacy-imported"
    });
    if (decision.status === "closed") {
      add({ type: "CLOSE_WORK_SESSION", workSessionId: decision.workSessionId, provenanceId: decision.workSessionId + ":legacy-closed" });
    }

    if (included.length) {
      safeId(decision.datasetId, "datasetId for " + branch.id);
      safeId(decision.datasetRevisionId, "datasetRevisionId for " + branch.id);
      const items = included.map(run => ({
        id: "legacy-run:" + run.id,
        source: { system: "paillasse-legacy-experiments", runId: run.id, branchId: branch.id, sourceTurnId: run.sourceTurnId || null },
        payload: structuredClone(run)
      }));
      add({
        type: "CREATE_DATASET",
        datasetId: decision.datasetId,
        revisionId: decision.datasetRevisionId,
        name: "Import historique — " + (branch.name || branch.id),
        items,
        sourceWorkSessionId: decision.workSessionId,
        provenanceId: decision.datasetRevisionId + ":legacy-imported"
      });
      for (const run of included) mapping.runs.push({ sourceId: run.id, action: "imported-as-dataset-item", datasetRevisionId: decision.datasetRevisionId, itemId: "legacy-run:" + run.id });
    }
    mapping.branches.push({
      sourceId: branch.id,
      workSessionId: decision.workSessionId,
      status: decision.status,
      datasetRevisionId: included.length ? decision.datasetRevisionId : null
    });
  }

  for (const run of sourceRuns) {
    if (!branchIds.has(run.branchId)) throw new Error("Orphan run cannot be imported: " + run.id);
  }
  for (const branch of sourceBranches) {
    for (const run of sourceRuns.filter(item => item.branchId === branch.id)) {
      if (!runDecisions[run.id]) throw new Error("Every legacy run needs an explicit decision: " + run.id);
    }
  }

  return {
    schemaVersion: 1,
    mode: "approved-plan-dry-run",
    batchKey,
    source: {
      productId,
      projectId,
      experienceId,
      fingerprint: sourceFingerprint,
      baseStateFingerprint: fingerprint(state),
      baseStateCanonical: canonical(state),
      branchCount: sourceBranches.length,
      runCount: sourceRuns.length
    },
    commands,
    mapping,
    validation: { valid: true, resultingStateFingerprint: fingerprint(candidate), resultingState: candidate },
    summary: {
      workSessionsCreated: mapping.branches.length,
      datasetsCreated: new Set(mapping.runs.filter(item => item.action === "imported-as-dataset-item").map(item => item.datasetRevisionId)).size,
      interactionsImported: mapping.runs.filter(item => item.action === "imported-as-dataset-item").length,
      interactionsExcluded: mapping.runs.filter(item => item.action === "excluded").length,
      commandsGenerated: commands.length,
      sourceModified: false,
      persisted: false
    }
  };
}
