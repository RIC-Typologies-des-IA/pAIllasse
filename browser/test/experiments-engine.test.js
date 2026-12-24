import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  compareExperimentRuns,
  createConfigurationSnapshot,
  createConversationBranch,
  createExperimentState,
  experimentStorageKey,
  getExperimentLineage,
  loadExperimentState,
  recordExperimentRun,
  remapExperimentState,
  removeConversationSubtree,
  removeExperimentBranchSubtree,
  removeExperimentLeafRun,
  saveExperimentState
} from "../src/experiments/engine.js";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";

test("configuration snapshots and experiment branches preserve independent configuration", () => {
  const config = createConfigurationSnapshot({ id: "cfg-a", documents: { prompt: "custom" } });
  const created = createConversationBranch(createExperimentState(), {
    sourceTurnId: "turn-12",
    sourceIndex: 12,
    configuration: config,
    contextTurns: [{ id: "turn-11", user: "avant" }],
    workspaceSnapshot: { criteria: { quality: "sufficient" } }
  });
  config.documents.prompt = "changed";
  assert.equal(created.branch.configurationSnapshot.documents.prompt, "custom");
  assert.equal(created.branch.sourceTurnId, "turn-12");
  assert.deepEqual(created.branch.contextTurnIds, ["turn-11"]);
  assert.equal(created.branch.workspaceSnapshot.criteria.quality, "sufficient");
});

test("records runs, updates snapshots and computes arbitrary numeric and categorical score comparisons", () => {
  const config = createConfigurationSnapshot({ id: "cfg-a" });
  const branch = createConversationBranch(createExperimentState(), { configuration: config });
  const first = recordExperimentRun(branch.state, {
    branchId: branch.branch.id,
    sourceTurnId: "turn-1",
    userMessage: "question",
    assistantMessage: "réponse A",
    scores: { user: { quality: 2, relevance: 3, category: "strong" }, assistant: { quality: 4 } }
  });
  const second = recordExperimentRun(first.state, {
    branchId: branch.branch.id,
    sourceTurnId: "turn-1",
    userMessage: "question",
    assistantMessage: "réponse B",
    scores: { user: { quality: 4, relevance: 2, category: "weak", coherence: 5 }, assistant: { quality: 3 } },
    scoring: { profileId: "quality", provenance: { provider: "mock-llm", model: "judge-v1" } },
    workspaceSnapshotAfter: { criteria: { quality: "updated" } }
  });
  const comparison = compareExperimentRuns(first.run, second.run);
  assert.equal(comparison.scoreDelta.quality, 2);
  assert.equal(comparison.scoreDelta.relevance, -1);
  assert.equal(comparison.scoreDelta.coherence, 5);
  assert.deepEqual(comparison.scoreChanges.category, { from: "strong", to: "weak" });
  assert.equal(comparison.assistantScoreDelta.quality, -1);
  assert.equal(comparison.assistantChanged, true);
  assert.equal(second.state.branches[0].workspaceSnapshot.criteria.quality, "updated");
  assert.deepEqual(second.run.scoring, { profileId: "quality", provenance: { provider: "mock-llm", model: "judge-v1" } });
});

test("compares direct score maps without treating a criterion named user as a side container", () => {
  const result = compareExperimentRuns(
    { scores: { user: 2, quality: 3 } },
    { scores: { user: 4, quality: 5 } }
  );
  assert.equal(result.scoreDelta.user, 2);
  assert.equal(result.scoreDelta.quality, 2);
});

test("preserves extension metadata and remaps only references to imported conversation turns", () => {
  const state = createExperimentState({
    customMetadata: { source: "legacy" },
    branches: [{ id: "branch-a", sourceTurnId: "turn-1", contextTurnIds: ["turn-0", "turn-1"], turnIds: ["run-1"] }],
    runs: [{ id: "run-1", branchId: "branch-a", sourceTurnId: "turn-1" }]
  });
  const remapped = remapExperimentState(state, new Map([["turn-0", "new-0"], ["turn-1", "new-1"]]));
  assert.equal(remapped.customMetadata.source, "legacy");
  assert.equal(remapped.branches[0].sourceTurnId, "new-1");
  assert.deepEqual(remapped.branches[0].contextTurnIds, ["new-0", "new-1"]);
  assert.equal(remapped.runs[0].sourceTurnId, "new-1");
  assert.equal(remapped.branches[0].turnIds[0], "run-1");
});

test("removes a branch subtree and only permits isolated deletion of the leaf run", () => {
  const config = createConfigurationSnapshot({ id: "cfg" });
  const root = createConversationBranch(createExperimentState(), { configuration: config, sourceTurnId: "turn-root" });
  const firstRun = recordExperimentRun(root.state, { branchId: root.branch.id, userMessage: "one", assistantMessage: "one" });
  const secondRun = recordExperimentRun(firstRun.state, { branchId: root.branch.id, userMessage: "two", assistantMessage: "two" });
  assert.throws(() => removeExperimentLeafRun(secondRun.state, root.branch.id, firstRun.run.id), /dernier nœud/);
  const leaf = removeExperimentLeafRun(secondRun.state, root.branch.id, secondRun.run.id);
  assert.equal(leaf.state.runs.length, 1);
  const child = createConversationBranch(leaf.state, { configuration: config, parentBranchId: root.branch.id, sourceTurnId: "turn-child" });
  const removed = removeExperimentBranchSubtree(child.state, root.branch.id);
  assert.deepEqual(removed.removedBranchIds, [root.branch.id, child.branch.id]);
  assert.equal(removed.state.branches.length, 0);
});

test("deleting a conversation node removes its suffix and forks sourced from that suffix", () => {
  const config = createConfigurationSnapshot({ id: "cfg" });
  const branch = createConversationBranch(createExperimentState(), { configuration: config, sourceTurnId: "turn-2" });
  const state = recordExperimentRun(branch.state, { branchId: branch.branch.id, userMessage: "x", assistantMessage: "y" }).state;
  const fork = createConversationBranch(state, { configuration: config, parentBranchId: branch.branch.id, sourceTurnId: "turn-3" });
  const turns = [
    { id: "turn-1" },
    { id: "turn-2" },
    { id: "turn-3" },
    { id: "turn-4", experiment: { branchId: branch.branch.id } }
  ];
  const removed = removeConversationSubtree(fork.state, { branchId: "main", turnId: "turn-2", turns });
  assert.deepEqual(removed.removedTurnIds.sort(), ["turn-2", "turn-3", "turn-4"]);
  assert.deepEqual(removed.removedBranchIds, [branch.branch.id, fork.branch.id]);
});

test("persists experiment state in a product-scoped setting and preserves legacy metadata", async () => {
  const db = await openPaillasseDatabase({ name: "experiments-test-" + crypto.randomUUID() });
  const state = createExperimentState({ customMetadata: { retained: true }, branches: [{ id: "b1" }], runs: [] });
  await saveExperimentState(db, "org.ric.product-a", "project-1", state);
  const loaded = await loadExperimentState(db, "org.ric.product-a", "project-1");
  assert.equal(loaded.customMetadata.retained, true);
  assert.equal(loaded.branches[0].id, "b1");
  assert.equal(experimentStorageKey("project-1"), "experiments:project-1");
  assert.throws(() => experimentStorageKey(""), /projet/);
  assert.equal((await loadExperimentState(db, "org.ric.product-b", "project-1")).branches.length, 0);
  db.close();
});
