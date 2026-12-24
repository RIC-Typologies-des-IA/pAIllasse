import test from "node:test";
import assert from "node:assert/strict";
import {
  createExperimentState, createConfigurationSnapshot, createConversationBranch,
  recordExperimentRun, getExperimentLineage, compareExperimentRuns, experimentStorageKey,
  remapExperimentState, removeExperimentBranchSubtree, removeExperimentLeafRun,
  removeConversationSubtree
} from "../src/experiments.js";

test("a branch snapshots its configuration and source context", () => {
  const config = createConfigurationSnapshot({ id: "cfg-a", documents: { prompt: "custom" } });
  const created = createConversationBranch(createExperimentState(), {
    sourceTurnId: "turn-12", sourceIndex: 12, configuration: config,
    contextTurns: [{ id: "turn-11" }], workspaceSnapshot: { notes: ["before"] }
  });
  config.documents.prompt = "changed";
  assert.equal(created.branch.configurationSnapshot.documents.prompt, "custom");
  assert.equal(created.branch.sourceTurnId, "turn-12");
  assert.deepEqual(created.branch.contextTurnIds, ["turn-11"]);
  assert.deepEqual(created.branch.workspaceSnapshot.notes, ["before"]);
});

test("records runs and resolves branch lineage", () => {
  const created = createConversationBranch(createExperimentState(), {
    sourceTurnId: "turn-1", configurationSnapshot: createConfigurationSnapshot({ id: "cfg-a" })
  });
  const recorded = recordExperimentRun(created.state, {
    branchId: created.branch.id, sourceTurnId: "turn-1",
    userMessage: "replay", assistantMessage: "result", workspaceSnapshotAfter: { note: "after" }
  });
  assert.equal(recorded.state.runs.length, 1);
  assert.deepEqual(recorded.state.branches[0].workspaceSnapshot, { note: "after" });
  assert.equal(getExperimentLineage(recorded.state, created.branch.id).length, 1);
});

test("experiment settings are isolated by project", () => {
  assert.equal(experimentStorageKey("project-a"), "experiments:project-a");
  assert.notEqual(experimentStorageKey("project-a"), experimentStorageKey("project-b"));
  assert.throws(() => experimentStorageKey(""), /projet/);
});

test("compares score dimensions generically without assuming ICARE dimensions", () => {
  const left = {
    sourceTurnId: "turn-1", userMessage: "same", assistantMessage: "A",
    scores: { user: { clarity: 0.2, evidence: 0.4 }, assistant: { clarity: 0.3 } }
  };
  const right = {
    sourceTurnId: "turn-1", userMessage: "same", assistantMessage: "B",
    scores: { user: { clarity: 0.7, evidence: 0.1, usefulness: 0.8 }, assistant: { clarity: 0.1, evidence: 0.9 } }
  };
  const result = compareExperimentRuns(left, right);
  assert.deepEqual(Object.keys(result.scoreDelta), ["clarity", "evidence", "usefulness"]);
  assert.ok(Math.abs(result.scoreDelta.clarity - 0.5) < 1e-10);
  assert.ok(Math.abs(result.scoreDelta.evidence + 0.3) < 1e-10);
  assert.ok(Math.abs(result.scoreDelta.usefulness - 0.8) < 1e-10);
  assert.ok(Math.abs(result.assistantScoreDelta.clarity + 0.2) < 1e-10);
  assert.ok(Math.abs(result.assistantScoreDelta.evidence - 0.9) < 1e-10);
  assert.equal(result.assistantChanged, true);
  assert.equal(result.sameSource, true);
});

test("project import remaps branch and run source references", () => {
  const state = createExperimentState({
    branches: [{ id: "branch-a", sourceTurnId: "turn-1", contextTurnIds: ["turn-0", "turn-1"], turnIds: ["run-1"] }],
    runs: [{ id: "run-1", branchId: "branch-a", sourceTurnId: "turn-1" }]
  });
  const remapped = remapExperimentState(state, new Map([["turn-0", "new-0"], ["turn-1", "new-1"]]));
  assert.equal(remapped.branches[0].sourceTurnId, "new-1");
  assert.deepEqual(remapped.branches[0].contextTurnIds, ["new-0", "new-1"]);
  assert.equal(remapped.runs[0].sourceTurnId, "new-1");
  assert.equal(remapped.branches[0].turnIds[0], "run-1");
});

test("removes a branch subtree and its runs", () => {
  const state = createExperimentState({
    branches: [{ id: "a", parentBranchId: "main", turnIds: ["ra"] }, { id: "b", parentBranchId: "a", turnIds: ["rb"] }],
    runs: [{ id: "ra", branchId: "a" }, { id: "rb", branchId: "b" }]
  });
  const result = removeExperimentBranchSubtree(state, "a");
  assert.deepEqual(result.removedBranchIds.sort(), ["a", "b"]);
  assert.deepEqual(result.removedRunIds.sort(), ["ra", "rb"]);
  assert.equal(result.state.branches.length, 0);
  assert.equal(result.state.runs.length, 0);
});

test("only removes the final run of a branch in isolation", () => {
  const state = createExperimentState({
    branches: [{ id: "a", turnIds: ["r1", "r2"] }],
    runs: [{ id: "r1", branchId: "a" }, { id: "r2", branchId: "a" }]
  });
  assert.throws(() => removeExperimentLeafRun(state, "a", "r1"), /dernier nœud/);
  const result = removeExperimentLeafRun(state, "a", "r2");
  assert.deepEqual(result.state.branches[0].turnIds, ["r1"]);
  assert.deepEqual(result.state.runs.map(run => run.id), ["r1"]);
});

test("deleting a conversation node removes its suffix and dependent forks", () => {
  const state = createExperimentState({
    branches: [
      { id: "a", parentBranchId: "main", sourceTurnId: "turn-2", turnIds: ["run-a"] },
      { id: "b", parentBranchId: "a", sourceTurnId: "run-a", turnIds: ["run-b"] }
    ],
    runs: [{ id: "run-a", branchId: "a" }, { id: "run-b", branchId: "b" }]
  });
  const turns = [
    { id: "turn-1" }, { id: "turn-2" }, { id: "turn-3" },
    { id: "run-a", experiment: { branchId: "a" } }, { id: "run-b", experiment: { branchId: "b" } }
  ];
  const result = removeConversationSubtree(state, { branchId: "main", turnId: "turn-2", turns });
  assert.deepEqual(result.removedTurnIds.sort(), ["run-a", "run-b", "turn-2", "turn-3"]);
  assert.deepEqual(result.removedBranchIds.sort(), ["a", "b"]);
  assert.deepEqual(result.removedRunIds.sort(), ["run-a", "run-b"]);
});

test("rejects cyclic experiment lineage", () => {
  const state = createExperimentState({ branches: [{ id: "a", parentBranchId: "b" }, { id: "b", parentBranchId: "a" }] });
  assert.throws(() => getExperimentLineage(state, "a"), /Cycle détecté/);
});
