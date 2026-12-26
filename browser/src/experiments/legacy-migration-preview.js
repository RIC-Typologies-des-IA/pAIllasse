const SECRET_KEY = /(?:api.?key|access.?token|refresh.?token|secret|password|credential|private.?key)/i;

function requireLegacyState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Legacy experiment state must be an object.");
  }
  for (const key of ["branches", "runs"]) {
    if (value[key] !== undefined && !Array.isArray(value[key])) {
      throw new TypeError("Legacy experiment " + key + " must be an array.");
    }
  }
  return value;
}

function secretPaths(value, path = "$", found = []) {
  if (!value || typeof value !== "object") return found;
  for (const [key, child] of Object.entries(value)) {
    const next = path + "." + key;
    if (SECRET_KEY.test(key)) found.push(next);
    else secretPaths(child, next, found);
  }
  return found;
}

function duplicateIds(items, label, issues) {
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) {
      issues.push({ code: "invalid-" + label + "-id", severity: "blocking", message: "Un élément " + label + " ne possède pas d'identifiant exploitable." });
      continue;
    }
    if (seen.has(item.id)) issues.push({ code: "duplicate-" + label + "-id", severity: "blocking", id: item.id, message: "Identifiant " + label + " dupliqué." });
    seen.add(item.id);
  }
  return seen;
}

/**
 * Read-only inventory of the legacy conversation experiment aggregate.
 * It deliberately emits no formal commands and never mutates or reinterprets
 * source payloads. A later, explicit approval step must decide each mapping.
 */
export function inspectLegacyExperimentState(value, { turnIds = [] } = {}) {
  const source = requireLegacyState(value);
  const branches = source.branches || [];
  const runs = source.runs || [];
  const issues = [];
  const branchIds = duplicateIds(branches, "branch", issues);
  const runIds = duplicateIds(runs, "run", issues);
  const turns = new Set(turnIds);
  const branchById = new Map(branches.filter(item => item && typeof item.id === "string").map(item => [item.id, item]));
  const runById = new Map(runs.filter(item => item && typeof item.id === "string").map(item => [item.id, item]));
  const activeBranchId = source.activeBranchId || "main";

  const runBranchCounts = new Map();
  for (const run of runs) {
    if (!run || typeof run !== "object") continue;
    if (typeof run.branchId !== "string" || !branchIds.has(run.branchId)) {
      issues.push({ code: "orphan-run", severity: "blocking", id: run.id || null, message: "Une exécution ne référence aucune branche connue." });
      continue;
    }
    runBranchCounts.set(run.branchId, (runBranchCounts.get(run.branchId) || 0) + 1);
    if (run.sourceTurnId && turns.size && !turns.has(run.sourceTurnId)) {
      issues.push({ code: "missing-run-source-turn", severity: "warning", id: run.id, sourceTurnId: run.sourceTurnId, message: "Le tour source de cette exécution n'est pas présent dans l'inventaire fourni." });
    }
  }

  const branchesReport = branches.filter(item => item && typeof item === "object").map(branch => {
    const linkedRuns = runs.filter(run => run?.branchId === branch.id);
    const listedRunIds = Array.isArray(branch.turnIds) ? branch.turnIds : [];
    const missingListedRuns = listedRunIds.filter(id => !runById.has(id));
    const unlistedRuns = linkedRuns.filter(run => !listedRunIds.includes(run.id)).map(run => run.id);
    const parentId = branch.parentBranchId && branch.parentBranchId !== "main" ? branch.parentBranchId : null;
    const secretFields = secretPaths({
      configurationSnapshot: branch.configurationSnapshot,
      workspaceSnapshot: branch.workspaceSnapshot,
      projectSnapshot: branch.projectSnapshot,
      contextTurns: branch.contextTurns
    });
    if (parentId && !branchById.has(parentId)) {
      issues.push({ code: "missing-parent-branch", severity: "warning", id: branch.id, parentBranchId: parentId, message: "La branche parente n'est pas présente dans l'agrégat." });
    }
    if (branch.sourceTurnId && turns.size && !turns.has(branch.sourceTurnId)) {
      issues.push({ code: "missing-branch-source-turn", severity: "warning", id: branch.id, sourceTurnId: branch.sourceTurnId, message: "Le tour source de cette branche n'est pas présent dans l'inventaire fourni." });
    }
    if (missingListedRuns.length || unlistedRuns.length) {
      issues.push({ code: "branch-run-index-mismatch", severity: "warning", id: branch.id, missingListedRunIds: missingListedRuns, unlistedRunIds: unlistedRuns, message: "La liste des exécutions de la branche et les exécutions indexées divergent." });
    }
    if (secretFields.length) {
      issues.push({ code: "secret-bearing-snapshot", severity: "blocking", id: branch.id, paths: secretFields, message: "Des champs ressemblant à des secrets sont présents dans les snapshots ; export formel interdit sans traitement explicite." });
    }
    return {
      id: branch.id || null,
      name: typeof branch.name === "string" ? branch.name : "",
      parentBranchId: parentId,
      sourceTurnId: branch.sourceTurnId || null,
      active: branch.id === activeBranchId,
      runCount: linkedRuns.length,
      configurationSnapshotPresent: Boolean(branch.configurationSnapshot),
      contextTurnCount: Array.isArray(branch.contextTurnIds) ? branch.contextTurnIds.length : (Array.isArray(branch.contextTurns) ? branch.contextTurns.length : 0),
      candidate: "work-session",
      decisionRequired: ["experienceId", "workSessionId", "active-or-closed-status"],
      importableNow: false
    };
  });

  const runsReport = runs.filter(item => item && typeof item === "object").map(run => {
    const secretFields = secretPaths({
      trace: run.trace,
      workflowTrace: run.workflowTrace,
      parameters: run.parameters,
      scoring: run.scoring,
      scores: run.scores
    });
    if (secretFields.length) {
      issues.push({ code: "secret-bearing-run", severity: "blocking", id: run.id || null, paths: secretFields, message: "Des champs ressemblant à des secrets sont présents dans les données d'exécution." });
    }
    return {
      id: run.id || null,
      branchId: run.branchId || null,
      sourceTurnId: run.sourceTurnId || null,
      candidate: "dataset-item",
      formalRunEligible: false,
      decisionRequired: ["datasetId", "itemSchema", "source-context"],
      importableNow: false
    };
  });

  if (activeBranchId !== "main" && !branchIds.has(activeBranchId)) {
    issues.push({ code: "missing-active-branch", severity: "blocking", activeBranchId, message: "La branche active déclarée n'existe pas dans l'agrégat." });
  }

  const parentCycles = [];
  const visited = new Set();
  for (const branch of branchesReport) {
    const path = new Set();
    let current = branch.id;
    while (current && branchById.has(current)) {
      if (path.has(current)) {
        parentCycles.push(current);
        break;
      }
      if (visited.has(current)) break;
      path.add(current);
      const parent = branchById.get(current)?.parentBranchId;
      current = parent && parent !== "main" ? parent : null;
    }
    for (const id of path) visited.add(id);
  }
  for (const id of new Set(parentCycles)) {
    issues.push({ code: "branch-parent-cycle", severity: "blocking", id, message: "Un cycle de filiation existe dans les branches historiques." });
  }

  return {
    schemaVersion: 1,
    mode: "read-only-preview",
    source: {
      schemaVersion: source.schemaVersion ?? null,
      activeBranchId,
      branchCount: branches.length,
      runCount: runs.length,
      suppliedTurnCount: turns.size
    },
    branches: branchesReport,
    runs: runsReport,
    issues,
    summary: {
      blockingIssueCount: issues.filter(issue => issue.severity === "blocking").length,
      warningCount: issues.filter(issue => issue.severity === "warning").length,
      unresolvedBranchCount: branchesReport.length,
      unresolvedRunCount: runsReport.length,
      formalCommandsGenerated: 0,
      sourceModified: false
    }
  };
}
