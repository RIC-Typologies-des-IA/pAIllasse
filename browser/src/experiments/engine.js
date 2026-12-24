import { getSetting, putSetting } from "../storage/indexeddb.js";

const clone = value => structuredClone(value ?? null);
const createId = () => globalThis.crypto?.randomUUID?.()
  || "exp-" + Date.now() + "-" + Math.random().toString(36).slice(2);

export const experimentStorageKey = projectId => {
  if (!projectId) throw new Error("Identifiant de projet requis pour les expériences.");
  return "experiments:" + projectId;
};

export function createExperimentState(value = {}) {
  const source = clone(value) || {};
  return {
    ...source,
    schemaVersion: 1,
    branches: Array.isArray(source.branches) ? source.branches : [],
    runs: Array.isArray(source.runs) ? source.runs : [],
    activeBranchId: source.activeBranchId || "main"
  };
}

export function remapExperimentState(state, turnIdMap) {
  const next = createExperimentState(state);
  const map = turnIdMap instanceof Map ? turnIdMap : new Map(Object.entries(turnIdMap || {}));
  const remap = value => value ? (map.get(value) || null) : null;
  next.branches = next.branches.map(branch => ({
    ...branch,
    sourceTurnId: remap(branch.sourceTurnId),
    contextTurnIds: (branch.contextTurnIds || []).map(remap).filter(Boolean),
    contextTurns: (branch.contextTurns || []).map(turn => ({ ...turn, id: remap(turn.id) })).filter(turn => turn.id)
  }));
  next.runs = next.runs.map(run => ({ ...run, sourceTurnId: remap(run.sourceTurnId) }));
  return next;
}

export function createConfigurationSnapshot({
  id: configurationId,
  name = "Configuration expérimentale",
  parentId = null,
  profileId = null,
  documents = {},
  workflow = null,
  model = null,
  parameters = {}
} = {}) {
  return {
    id: configurationId || createId(),
    name,
    parentId,
    profileId,
    createdAt: new Date().toISOString(),
    documents: clone(documents),
    workflow: clone(workflow),
    model: clone(model),
    parameters: clone(parameters)
  };
}

export function createConversationBranch(state, {
  name = "Expérience",
  parentBranchId = null,
  sourceTurnId = null,
  sourceIndex = null,
  configuration,
  configurationSnapshot = null,
  contextTurns = [],
  workspaceSnapshot = null,
  projectSnapshot = null,
  initialMessage = null
} = {}) {
  if (!configuration && !configurationSnapshot) throw new Error("Une configuration expérimentale est obligatoire.");
  const next = createExperimentState(state);
  const snapshot = clone(configurationSnapshot || configuration);
  if (!snapshot?.id) throw new Error("Instantané de configuration invalide.");
  const branch = {
    id: createId(),
    name,
    parentBranchId: parentBranchId || "main",
    sourceTurnId,
    sourceIndex,
    configurationId: snapshot.id,
    configurationSnapshot: snapshot,
    contextTurnIds: clone((contextTurns || []).map(turn => turn.id).filter(Boolean)),
    workspaceSnapshot: clone(workspaceSnapshot),
    projectSnapshot: clone(projectSnapshot),
    initialMessage,
    createdAt: new Date().toISOString(),
    turnIds: []
  };
  next.branches.push(branch);
  next.activeBranchId = branch.id;
  return { state: next, branch };
}

export function recordExperimentRun(state, {
  branchId,
  configurationId = null,
  sourceTurnId = null,
  userMessage,
  assistantMessage,
  trace,
  workflowTrace = [],
  model = null,
  parameters = {},
  scores = null,
  scoring = null,
  workspaceSnapshotAfter = null
} = {}) {
  const next = createExperimentState(state);
  const branch = next.branches.find(item => item.id === branchId);
  if (!branch) throw new Error("Branche expérimentale introuvable.");
  const run = {
    id: createId(),
    branchId,
    configurationId: configurationId || branch.configurationId,
    sourceTurnId,
    userMessage: String(userMessage || ""),
    assistantMessage: String(assistantMessage || ""),
    trace: clone(trace || []),
    workflowTrace: clone(workflowTrace),
    model: clone(model),
    parameters: clone(parameters),
    scores: clone(scores),
    ...(scoring ? { scoring: clone(scoring) } : {}),
    createdAt: new Date().toISOString()
  };
  next.runs.push(run);
  branch.turnIds.push(run.id);
  if (workspaceSnapshotAfter) branch.workspaceSnapshot = clone(workspaceSnapshotAfter);
  return { state: next, run };
}

export function removeExperimentBranchSubtree(state, branchId) {
  const next = createExperimentState(state);
  const root = next.branches.find(branch => branch.id === branchId);
  if (!root) throw new Error("Branche expérimentale introuvable.");
  const removed = new Set([branchId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const branch of next.branches) {
      if (!removed.has(branch.id) && removed.has(branch.parentBranchId || "main")) {
        removed.add(branch.id);
        changed = true;
      }
    }
  }
  const removedRuns = next.runs.filter(run => removed.has(run.branchId)).map(run => run.id);
  next.branches = next.branches.filter(branch => !removed.has(branch.id));
  next.runs = next.runs.filter(run => !removed.has(run.branchId));
  if (removed.has(next.activeBranchId)) next.activeBranchId = root.parentBranchId || "main";
  return { state: next, removedBranchIds: [...removed], removedRunIds: removedRuns };
}

export function removeExperimentLeafRun(state, branchId, runId, sourceTurnId = null) {
  const next = createExperimentState(state);
  const branch = next.branches.find(item => item.id === branchId);
  if (!branch) throw new Error("Branche expérimentale introuvable.");
  if (branch.turnIds?.at(-1) !== runId) throw new Error("Seul le dernier nœud de la branche peut être supprimé isolément.");
  if (sourceTurnId && next.branches.some(item => item.sourceTurnId === sourceTurnId)) {
    throw new Error("Ce nœud est la source d’une autre branche : supprimez d’abord cette branche.");
  }
  if (!next.runs.some(run => run.id === runId && run.branchId === branchId)) {
    throw new Error("Exécution expérimentale introuvable.");
  }
  branch.turnIds = branch.turnIds.slice(0, -1);
  next.runs = next.runs.filter(run => run.id !== runId);
  return { state: next, removedRunId: runId };
}

export function getExperimentLineage(state, branchId) {
  const next = createExperimentState(state);
  const lineage = [];
  const seen = new Set();
  let current = next.branches.find(item => item.id === branchId);
  while (current) {
    if (seen.has(current.id)) throw new Error("Cycle détecté dans les branches expérimentales.");
    seen.add(current.id);
    lineage.unshift(current);
    current = next.branches.find(item => item.id === current.parentBranchId);
  }
  return lineage;
}

function sideScores(run, side) {
  const scores = run?.scores;
  if (!scores || typeof scores !== "object" || Array.isArray(scores)) return {};
  const hasNestedSides = ["user", "assistant"].some(key =>
    scores[key] && typeof scores[key] === "object" && !Array.isArray(scores[key])
  );
  if (!hasNestedSides) return scores;
  const selected = scores[side];
  return selected && typeof selected === "object" && !Array.isArray(selected) ? selected : {};
}

function numericValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function compareScoreMaps(left, right) {
  const delta = {};
  const changes = {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    const leftValue = left[key];
    const rightValue = right[key];
    const leftNumber = numericValue(leftValue);
    const rightNumber = numericValue(rightValue);
    const leftMissing = leftValue === undefined || leftValue === null;
    const rightMissing = rightValue === undefined || rightValue === null;
    if ((leftNumber !== null || leftMissing) && (rightNumber !== null || rightMissing)) {
      delta[key] = (rightNumber ?? 0) - (leftNumber ?? 0);
    } else if (leftValue !== rightValue) {
      changes[key] = { from: leftValue ?? null, to: rightValue ?? null };
    }
  }
  return { delta, changes };
}

export function compareExperimentRuns(left, right) {
  if (!left || !right) throw new Error("Deux exécutions sont nécessaires.");
  const user = compareScoreMaps(sideScores(left, "user"), sideScores(right, "user"));
  const assistant = compareScoreMaps(sideScores(left, "assistant"), sideScores(right, "assistant"));
  return {
    sameSource: left.sourceTurnId === right.sourceTurnId,
    sameMessage: left.userMessage === right.userMessage,
    assistantChanged: left.assistantMessage !== right.assistantMessage,
    configurationIds: [left.configurationId || null, right.configurationId || null],
    scoreDelta: user.delta,
    scoreChanges: user.changes,
    assistantScoreDelta: assistant.delta,
    assistantScoreChanges: assistant.changes
  };
}

export function removeConversationSubtree(state, { branchId = "main", turnId, turns = [] } = {}) {
  const next = createExperimentState(state);
  const selectedTurn = turns.find(turn => turn.id === turnId);
  if (!selectedTurn) throw new Error("Nœud de conversation introuvable.");
  const selectedBranchId = branchId || "main";
  const ownTurns = selectedBranchId === "main"
    ? turns.filter(turn => !turn.experiment?.branchId)
    : turns.filter(turn => turn.experiment?.branchId === selectedBranchId);
  const selectedIndex = ownTurns.findIndex(turn => turn.id === turnId);
  if (selectedIndex < 0) throw new Error("Le nœud sélectionné n’appartient pas à cette branche.");
  const selectedBranch = selectedBranchId === "main" ? null : next.branches.find(branch => branch.id === selectedBranchId);
  if (selectedBranchId !== "main" && !selectedBranch) throw new Error("Branche expérimentale introuvable.");

  const removedTurnIds = new Set(ownTurns.slice(selectedIndex).map(turn => turn.id));
  const removedRunIds = new Set();
  if (selectedBranch) {
    for (const runId of (selectedBranch.turnIds || []).slice(selectedIndex)) removedRunIds.add(runId);
    selectedBranch.turnIds = (selectedBranch.turnIds || []).slice(0, selectedIndex);
  }

  const removedBranchIds = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const branch of next.branches) {
      if (removedBranchIds.has(branch.id)) continue;
      const sourceRemoved = removedTurnIds.has(branch.sourceTurnId);
      const parentRemoved = removedBranchIds.has(branch.parentBranchId || "main");
      if (sourceRemoved || parentRemoved) {
        removedBranchIds.add(branch.id);
        changed = true;
      }
    }
  }
  for (const turn of turns) {
    if (removedBranchIds.has(turn.experiment?.branchId)) removedTurnIds.add(turn.id);
  }
  for (const run of next.runs) {
    if (removedBranchIds.has(run.branchId) || removedRunIds.has(run.id)) removedRunIds.add(run.id);
  }

  next.branches = next.branches.filter(branch => !removedBranchIds.has(branch.id));
  next.runs = next.runs.filter(run => !removedRunIds.has(run.id));
  if (removedBranchIds.has(next.activeBranchId)) next.activeBranchId = selectedBranchId;
  return {
    state: next,
    removedTurnIds: [...removedTurnIds],
    removedBranchIds: [...removedBranchIds],
    removedRunIds: [...removedRunIds],
    selectedIndex
  };
}

export async function loadExperimentState(db, productId, projectId) {
  return createExperimentState(await getSetting(db, productId, experimentStorageKey(projectId)));
}

export async function saveExperimentState(db, productId, projectId, state) {
  const normalized = createExperimentState(state);
  await putSetting(db, productId, experimentStorageKey(projectId), normalized, { projectId });
  return normalized;
}
