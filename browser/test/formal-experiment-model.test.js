import test from "node:test";
import assert from "node:assert/strict";
import {
  applyExperimentCommand,
  createFormalExperimentState,
  validateFormalExperimentState
} from "../src/experiments/formal-model.js";

function fixture() {
  let state = createFormalExperimentState();
  const apply = command => { state = applyExperimentCommand(state, { at: "2026-01-01T00:00:00.000Z", ...command }); return state; };
  apply({ type: "CREATE_EXPERIENCE", experienceId: "exp-1" });
  apply({ type: "CREATE_CONFIGURATION", experienceId: "exp-1", configurationId: "cfg-A", revisionId: "cfg-A-r1", content: { prompt: "A" } });
  apply({ type: "CREATE_CONFIGURATION", experienceId: "exp-1", configurationId: "cfg-B", revisionId: "cfg-B-r1", content: { prompt: "B" } });
  apply({ type: "CREATE_DATASET", datasetId: "data-1", revisionId: "data-1-r1", items: [{ id: "case-1", input: "same input" }] });
  apply({ type: "CREATE_PROTOCOL", experienceId: "exp-1", protocolId: "protocol-1", revisionId: "protocol-1-r1", configurationRevisionIds: ["cfg-A-r1", "cfg-B-r1"], datasetRevisionId: "data-1-r1" });
  return { get state() { return state; }, apply };
}

function startRun(f, runId, executionId = "execution-" + runId) {
  f.apply({ type: "START_RUN", runId, executionId });
  return executionId;
}

function checkpointRunItem(f, runId, executionId, datasetItemId, response = { ok: true }) {
  f.apply({ type: "START_RUN_ITEM", runId, executionId, datasetItemId });
  f.apply({ type: "APPEND_RUN_RESULT", runId, executionId, result: { datasetItemId, response } });
}

function finishRun(f, runId, executionId, result = {}) {
  f.apply({ type: "FINISH_RUN", runId, executionId, result });
}

test("configuration revisions are append-only and do not rewrite previous snapshots", () => {
  const f = fixture();
  const before = structuredClone(f.state.configurationRevisions[0]);
  f.apply({ type: "REVISE_CONFIGURATION", configurationId: "cfg-A", revisionId: "cfg-A-r2", content: { prompt: "A revised" } });
  assert.deepEqual(f.state.configurationRevisions[0], before);
  assert.equal(f.state.configurations.find(x => x.id === "cfg-A").headRevisionId, "cfg-A-r2");
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("experience revisions do not rewrite protocols already bound to an earlier revision", () => {
  const f = fixture();
  f.apply({ type: "REVISE_EXPERIENCE", experienceId: "exp-1", revisionId: "exp-1-r2", content: { question: "new research question" } });
  assert.equal(f.state.protocolRevisions[0].experienceRevisionId, "exp-1-r1");
  assert.equal(f.state.experiences[0].headRevisionId, "exp-1-r2");
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("a closed work session can be frozen into a dataset revision", () => {
  const f = fixture();
  f.apply({ type: "CREATE_WORK_SESSION", workSessionId: "session-1", experienceId: "exp-1", configurationRevisionId: "cfg-A-r1" });
  assert.throws(() => f.apply({ type: "CREATE_DATASET", datasetId: "session-data", revisionId: "session-data-r1", items: [], sourceWorkSessionId: "session-1" }), /Close the work session/);
  f.apply({ type: "CLOSE_WORK_SESSION", workSessionId: "session-1" });
  f.apply({ type: "CREATE_DATASET", datasetId: "session-data", revisionId: "session-data-r1", items: [{ id: "interaction-1" }], sourceWorkSessionId: "session-1" });
  assert.equal(f.state.datasetRevisions.find(x => x.id === "session-data-r1").sourceWorkSessionId, "session-1");
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("older formal work sessions normalize to an empty capture collection", () => {
  const state = createFormalExperimentState({
    experiences: [{ id: "legacy-exp", headRevisionId: null }],
    workSessions: [{ id: "legacy-session", experienceId: "legacy-exp", status: "closed", startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:01:00.000Z" }]
  });
  assert.deepEqual(state.workSessions[0].items, []);
  assert.equal(validateFormalExperimentState(state), true);
});

test("work session items are append-only and cannot be captured after closure", () => {
  const f = fixture();
  f.apply({ type: "CREATE_WORK_SESSION", workSessionId: "capture-session", experienceId: "exp-1" });
  f.apply({ type: "APPEND_WORK_SESSION_ITEM", workSessionId: "capture-session", itemId: "item-1", payload: { role: "user", content: "Question de recherche" }, source: { conversationId: "chat-1", messageId: "message-1" } });
  assert.equal(f.state.workSessions[0].items.length, 1);
  assert.throws(() => f.apply({ type: "APPEND_WORK_SESSION_ITEM", workSessionId: "capture-session", itemId: "item-1", payload: {} }), /Duplicate work session item id/);
  f.apply({ type: "CLOSE_WORK_SESSION", workSessionId: "capture-session" });
  assert.throws(() => f.apply({ type: "APPEND_WORK_SESSION_ITEM", workSessionId: "capture-session", itemId: "item-2", payload: {} }), /Only an active work session/);
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("closed work session can create a dataset from selected captured items", () => {
  const f = fixture();
  f.apply({ type: "CREATE_WORK_SESSION", workSessionId: "dataset-session", experienceId: "exp-1" });
  f.apply({ type: "APPEND_WORK_SESSION_ITEM", workSessionId: "dataset-session", itemId: "captured-1", payload: { input: "one" } });
  f.apply({ type: "APPEND_WORK_SESSION_ITEM", workSessionId: "dataset-session", itemId: "captured-2", payload: { input: "two" } });
  assert.throws(() => f.apply({ type: "CREATE_DATASET_FROM_WORK_SESSION", workSessionId: "dataset-session", datasetId: "captured-data", revisionId: "captured-data-r1" }), /Close the work session/);
  f.apply({ type: "CLOSE_WORK_SESSION", workSessionId: "dataset-session" });
  f.apply({ type: "CREATE_DATASET_FROM_WORK_SESSION", workSessionId: "dataset-session", itemIds: ["captured-2"], datasetId: "captured-data", revisionId: "captured-data-r1" });
  const revision = f.state.datasetRevisions.find(item => item.id === "captured-data-r1");
  assert.equal(revision.sourceWorkSessionId, "dataset-session");
  assert.deepEqual(revision.items.map(item => item.id), ["captured-2"]);
  assert.deepEqual(revision.items[0].payload, { input: "two" });
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("captured work session items reject secret material", () => {
  const f = fixture();
  f.apply({ type: "CREATE_WORK_SESSION", workSessionId: "safe-session", experienceId: "exp-1" });
  assert.throws(() => f.apply({ type: "APPEND_WORK_SESSION_ITEM", workSessionId: "safe-session", itemId: "secret-item", payload: { provider: { apiKey: "never" } } }), /Secret material/);
  assert.equal(f.state.workSessions[0].items.length, 0);
});

test("same dataset can be run concurrently with two competing configurations", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "run-A", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  f.apply({ type: "PLAN_RUN", runId: "run-B", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-B-r1" });
  assert.equal(f.state.runs.length, 2);
  assert.deepEqual(f.state.runs.map(x => x.datasetRevisionId), ["data-1-r1", "data-1-r1"]);
  assert.deepEqual(f.state.runs.map(x => x.configurationRevisionId), ["cfg-A-r1", "cfg-B-r1"]);
});

test("a planned run keeps its configuration revision when the logical configuration advances", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "run-pinned", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  f.apply({ type: "REVISE_CONFIGURATION", configurationId: "cfg-A", revisionId: "cfg-A-r2", content: { prompt: "new prompt" } });
  assert.equal(f.state.runs[0].configurationRevisionId, "cfg-A-r1");
  assert.equal(f.state.configurationRevisions.find(x => x.id === "cfg-A-r2").content.prompt, "new prompt");
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("replay creates an independent run and preserves the source run", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "run-original", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  assert.throws(() => f.apply({ type: "REPLAY_RUN", sourceRunId: "run-original", runId: "run-too-early" }), /terminal run/);
  const originalExecution = startRun(f, "run-original");
  checkpointRunItem(f, "run-original", originalExecution, "case-1", { answer: "original" });
  finishRun(f, "run-original", originalExecution, { answer: "original" });
  const original = structuredClone(f.state.runs[0]);
  f.apply({ type: "REPLAY_RUN", sourceRunId: "run-original", runId: "run-replay" });
  assert.deepEqual(f.state.runs[0], original);
  assert.equal(f.state.runs[1].replayOfRunId, "run-original");
  assert.equal(f.state.runs[1].status, "planned");
  assert.notEqual(f.state.runs[0].id, f.state.runs[1].id);
});

test("a run cannot use a configuration outside its frozen protocol", () => {
  const f = fixture();
  f.apply({ type: "CREATE_CONFIGURATION", experienceId: "exp-1", configurationId: "cfg-C", revisionId: "cfg-C-r1", content: { prompt: "C" } });
  const before = structuredClone(f.state);
  assert.throws(() => f.apply({ type: "PLAN_RUN", runId: "run-invalid", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-C-r1" }), /not part of this protocol/);
  assert.deepEqual(f.state, before);
});

test("run lifecycle rejects illegal transitions and terminal regression", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "run-1", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  assert.throws(() => f.apply({ type: "FINISH_RUN", runId: "run-1", result: {} }), /Only a running run can finish/);
  const executionId = startRun(f, "run-1");
  checkpointRunItem(f, "run-1", executionId, "case-1", { ok: true });
  finishRun(f, "run-1", executionId, { ok: true });
  assert.throws(() => f.apply({ type: "START_RUN", runId: "run-1" }), /Only a planned run can start/);
  assert.equal(f.state.runs[0].status, "completed");
});

test("dataset derivation cycles are rejected", () => {
  const f = fixture();
  f.apply({ type: "REVISE_DATASET", datasetId: "data-1", revisionId: "data-1-r2", items: [], derivedFromRevisionIds: ["data-1-r1"] });
  const corrupted = structuredClone(f.state);
  corrupted.datasetRevisions[0].derivedFromRevisionIds = ["data-1-r2"];
  assert.throws(() => validateFormalExperimentState(corrupted), /cycle detected/i);
});

test("idempotency keys deduplicate identical commands and reject key reuse", () => {
  let state = createFormalExperimentState();
  const command = { type: "CREATE_EXPERIENCE", experienceId: "exp-idem", idempotencyKey: "request-1", at: "2026-01-01T00:00:00.000Z" };
  state = applyExperimentCommand(state, command);
  const once = structuredClone(state);
  state = applyExperimentCommand(state, command);
  assert.deepEqual(state, once);
  assert.throws(() => applyExperimentCommand(state, { ...command, experienceId: "other" }), /different command/);
});

test("failed commands are atomic: the caller's prior state is untouched", () => {
  const f = fixture();
  const before = structuredClone(f.state);
  assert.throws(() => f.apply({ type: "REVISE_CONFIGURATION", configurationId: "missing", revisionId: "r1", content: {} }), /not found/);
  assert.deepEqual(f.state, before);
});

test("rejects raw credentials in experiment snapshots", () => {
  const state = createFormalExperimentState();
  assert.throws(() => applyExperimentCommand(state, {
    type: "CREATE_EXPERIENCE",
    experienceId: "exp-secret",
    content: { provider: { apiKey: "must-not-be-persisted" } }
  }), /Secret material must not be stored/);
  assert.deepEqual(state.experiences, []);
});

test("pins the product descriptor and extension versions in configuration revisions and runs", () => {
  let state = createFormalExperimentState();
  const productContext = {
    productId: "org.example.method",
    descriptorVersion: "2.1.0",
    descriptorSchemaVersion: 1,
    descriptorFingerprint: "sha256:" + "a".repeat(64),
    extensionVersions: { "org.example.scoring": "1.4.0" }
  };
  const apply = command => { state = applyExperimentCommand(state, { at: "2026-01-01T00:00:00.000Z", ...command }); };
  apply({ type: "CREATE_EXPERIENCE", experienceId: "exp-context" });
  apply({ type: "CREATE_CONFIGURATION", experienceId: "exp-context", configurationId: "cfg-context", revisionId: "cfg-context-r1", content: { promptRef: "prompt-A" }, productContext });
  apply({ type: "CREATE_DATASET", datasetId: "data-context", revisionId: "data-context-r1", items: [{ id: "case-1" }] });
  apply({ type: "CREATE_PROTOCOL", experienceId: "exp-context", protocolId: "protocol-context", revisionId: "protocol-context-r1", configurationRevisionIds: ["cfg-context-r1"], datasetRevisionId: "data-context-r1" });
  apply({ type: "PLAN_RUN", runId: "run-context", protocolRevisionId: "protocol-context-r1" });
  assert.deepEqual(state.runs[0].productContext, productContext);
  const originalFingerprint = state.configurationRevisions[0].contentFingerprint;
  apply({
    type: "REVISE_CONFIGURATION",
    configurationId: "cfg-context",
    revisionId: "cfg-context-r2",
    content: { promptRef: "prompt-A" },
    productContext: { ...productContext, descriptorVersion: "2.2.0", descriptorFingerprint: "sha256:" + "b".repeat(64) }
  });
  assert.equal(state.configurationRevisions[0].contentFingerprint, originalFingerprint);
  assert.equal(state.configurationRevisions[1].productContext.descriptorVersion, "2.2.0");
  assert.equal(state.runs[0].productContext.descriptorVersion, "2.1.0");
  assert.equal(validateFormalExperimentState(state), true);
});

test("rejects malformed or secret-bearing product descriptor context", () => {
  const state = createFormalExperimentState();
  assert.throws(() => applyExperimentCommand(state, {
    type: "CREATE_EXPERIENCE", experienceId: "exp-bad-context",
    content: { descriptor: { apiKey: "never" } }
  }), /Secret material/);
  assert.throws(() => {
    let next = applyExperimentCommand(state, { type: "CREATE_EXPERIENCE", experienceId: "exp-bad-extension" });
    next = applyExperimentCommand(next, {
      type: "CREATE_CONFIGURATION", experienceId: "exp-bad-extension", configurationId: "cfg-bad-extension",
      revisionId: "cfg-bad-extension-r1", content: {},
      productContext: {
        productId: "org.example", descriptorVersion: "1.0.0", descriptorSchemaVersion: 1,
        descriptorFingerprint: "sha256:" + "a".repeat(64), extensionVersions: { BadExtension: "1.0.0" }
      }
    });
  }, /invalid extension identifier/);
  assert.throws(() => {
    let next = applyExperimentCommand(state, { type: "CREATE_EXPERIENCE", experienceId: "exp-good" });
    next = applyExperimentCommand(next, {
      type: "CREATE_CONFIGURATION", experienceId: "exp-good", configurationId: "cfg-bad",
      revisionId: "cfg-bad-r1", content: {},
      productContext: { productId: "org.example", descriptorVersion: "1.0.0", descriptorSchemaVersion: 1, descriptorFingerprint: "not-a-hash" }
    });
  }, /SHA-256 fingerprint/);
});

test("detects tampering with immutable revision payloads", () => {
  const f = fixture();
  const corrupted = structuredClone(f.state);
  corrupted.configurationRevisions[0].content.prompt = "tampered";
  assert.throws(() => validateFormalExperimentState(corrupted), /fingerprint mismatch/);
});

test("rejects inconsistent run timestamps and replay references", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "run-timestamp", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  const corrupted = structuredClone(f.state);
  corrupted.runs[0].startedAt = "2026-01-01T00:00:00.000Z";
  assert.throws(() => validateFormalExperimentState(corrupted), /planned run cannot have/);
  const replayCorrupted = structuredClone(f.state);
  replayCorrupted.runs[0].replayOfRunId = "run-timestamp";
  assert.throws(() => validateFormalExperimentState(replayCorrupted), /different terminal source run/);
});

test("rejects non-JSON and cyclic command payloads before persistence", () => {
  const state = createFormalExperimentState();
  assert.throws(() => applyExperimentCommand(state, {
    type: "CREATE_EXPERIENCE", experienceId: "exp-date", content: { createdAt: new Date() }
  }), /plain JSON objects/);
  assert.throws(() => applyExperimentCommand(state, {
    type: "CREATE_EXPERIENCE", experienceId: "exp-nan", content: { score: Number.NaN }
  }), /non-finite number/);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => applyExperimentCommand(state, {
    type: "CREATE_EXPERIENCE", experienceId: "exp-cycle", content: cyclic
  }), /circular reference/);
});

test("rejects unknown formal state fields and malformed collections instead of dropping data", () => {
  assert.throws(() => createFormalExperimentState({ schemaVersion: 1, legacyMetadata: { important: true } }), /Unknown formal experiment state field/);
  assert.throws(() => createFormalExperimentState({ schemaVersion: 1, configurations: {} }), /collection must be an array/);
  assert.throws(() => createFormalExperimentState({ schemaVersion: 99 }), /Unsupported formal experiment schema version/);
});

test("keeps sibling configuration revisions available for parallel protocol runs", () => {
  const f = fixture();
  f.apply({
    type: "REVISE_CONFIGURATION", configurationId: "cfg-A", revisionId: "cfg-A-r2",
    parentRevisionId: "cfg-A-r1", content: { prompt: "A variant 1" }
  });
  f.apply({
    type: "REVISE_CONFIGURATION", configurationId: "cfg-A", revisionId: "cfg-A-r3",
    parentRevisionId: "cfg-A-r1", content: { prompt: "A variant 2" }
  });
  f.apply({
    type: "REVISE_PROTOCOL", protocolId: "protocol-1", revisionId: "protocol-1-r2",
    experienceRevisionId: "exp-1-r1", configurationRevisionIds: ["cfg-A-r2", "cfg-A-r3"],
    datasetRevisionId: "data-1-r1"
  });
  f.apply({ type: "PLAN_RUN", runId: "run-A2", protocolRevisionId: "protocol-1-r2", configurationRevisionId: "cfg-A-r2" });
  f.apply({ type: "PLAN_RUN", runId: "run-A3", protocolRevisionId: "protocol-1-r2", configurationRevisionId: "cfg-A-r3" });
  assert.equal(f.state.configurations.find(x => x.id === "cfg-A").headRevisionId, "cfg-A-r3");
  assert.deepEqual(f.state.configurationRevisions.slice(-2).map(x => x.parentRevisionId), ["cfg-A-r1", "cfg-A-r1"]);
  assert.deepEqual(f.state.runs.map(x => x.datasetRevisionId), ["data-1-r1", "data-1-r1"]);
  assert.deepEqual(f.state.runs.map(x => x.configurationRevisionId), ["cfg-A-r2", "cfg-A-r3"]);
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("plans every protocol configuration as one atomic parallel run batch", () => {
  const f = fixture();
  f.apply({
    type: "PLAN_PROTOCOL_RUNS",
    batchId: "batch-parallel-1",
    protocolRevisionId: "protocol-1-r1",
    at: "2026-01-01T00:00:00.000Z",
    runs: [
      { runId: "batch-A", configurationRevisionId: "cfg-A-r1", effectiveParameters: { temperature: 0 } },
      { runId: "batch-B", configurationRevisionId: "cfg-B-r1", effectiveParameters: { temperature: 0 } }
    ]
  });
  assert.equal(f.state.runs.length, 2);
  assert.deepEqual(f.state.runs.map(run => run.batchId), ["batch-parallel-1", "batch-parallel-1"]);
  assert.deepEqual(f.state.runs.map(run => run.configurationRevisionId).sort(), ["cfg-A-r1", "cfg-B-r1"]);
  assert.deepEqual(f.state.runs.map(run => run.datasetRevisionId), ["data-1-r1", "data-1-r1"]);
  assert.deepEqual(f.state.runs.map(run => run.createdAt), ["2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"]);
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("rolls back the entire protocol batch if one planned run is invalid", () => {
  const f = fixture();
  assert.throws(() => f.apply({
    type: "PLAN_PROTOCOL_RUNS",
    batchId: "batch-invalid-1",
    protocolRevisionId: "protocol-1-r1",
    runs: [
      { runId: "batch-A", configurationRevisionId: "cfg-A-r1" },
      { runId: "batch-B", configurationRevisionId: "not-in-protocol" }
    ]
  }), /cover each declared configuration revision exactly once/);
  assert.equal(f.state.runs.length, 0);
});

test("rolls back earlier batch members when a later run identifier already exists", () => {
  const f = fixture();
  f.apply({
    type: "PLAN_RUN", runId: "already-planned", protocolRevisionId: "protocol-1-r1",
    configurationRevisionId: "cfg-A-r1"
  });
  assert.throws(() => f.apply({
    type: "PLAN_PROTOCOL_RUNS",
    batchId: "batch-invalid-2",
    protocolRevisionId: "protocol-1-r1",
    runs: [
      { runId: "would-be-partial", configurationRevisionId: "cfg-B-r1" },
      { runId: "already-planned", configurationRevisionId: "cfg-A-r1" }
    ]
   }), /Duplicate run id/);
  assert.deepEqual(f.state.runs.map(run => run.id), ["already-planned"]);
});

test("replays a complete protocol batch in parallel with explicit source-run lineage", () => {
  const f = fixture();
  f.apply({
    type: "PLAN_PROTOCOL_RUNS", batchId: "batch-original", protocolRevisionId: "protocol-1-r1",
    runs: [
      { runId: "original-A", configurationRevisionId: "cfg-A-r1" },
      { runId: "original-B", configurationRevisionId: "cfg-B-r1" }
    ]
  });
  for (const runId of ["original-A", "original-B"]) {
    const executionId = startRun(f, runId);
    checkpointRunItem(f, runId, executionId, "case-1", { ok: true });
    finishRun(f, runId, executionId, { ok: true });
  }
  f.apply({
    type: "REPLAY_PROTOCOL_RUNS", sourceBatchId: "batch-original", batchId: "batch-replay",
    runs: [
      { runId: "replay-A", configurationRevisionId: "cfg-A-r1" },
      { runId: "replay-B", configurationRevisionId: "cfg-B-r1" }
    ]
  });
  const replayRuns = f.state.runs.filter(run => run.batchId === "batch-replay");
  assert.deepEqual(replayRuns.map(run => run.replayOfRunId), ["original-A", "original-B"]);
  assert.deepEqual(replayRuns.map(run => run.status), ["planned", "planned"]);
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("rejects a parallel batch replay while any source run is still active", () => {
  const f = fixture();
  f.apply({
    type: "PLAN_PROTOCOL_RUNS", batchId: "batch-active", protocolRevisionId: "protocol-1-r1",
    runs: [
      { runId: "active-A", configurationRevisionId: "cfg-A-r1" },
      { runId: "active-B", configurationRevisionId: "cfg-B-r1" }
    ]
  });
  startRun(f, "active-A");
  assert.throws(() => f.apply({
    type: "REPLAY_PROTOCOL_RUNS", sourceBatchId: "batch-active", batchId: "batch-replay-invalid",
    runs: [
      { runId: "replay-A", configurationRevisionId: "cfg-A-r1" },
      { runId: "replay-B", configurationRevisionId: "cfg-B-r1" }
    ]
   }), /batch replay must be terminal/);
  assert.equal(f.state.runs.length, 2);
});

test("run checkpoints are unique and restricted to the frozen dataset", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "checkpoint-run", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  const executionId = startRun(f, "checkpoint-run");
  const result = { datasetItemId: "case-1", response: { content: "ok" } };
  f.apply({ type: "START_RUN_ITEM", runId: "checkpoint-run", executionId, datasetItemId: "case-1" });
  f.apply({ type: "APPEND_RUN_RESULT", runId: "checkpoint-run", executionId, result });
  assert.throws(() => f.apply({ type: "APPEND_RUN_RESULT", runId: "checkpoint-run", executionId, result }), /currently in-flight dataset item/);
  assert.throws(() => f.apply({ type: "START_RUN_ITEM", runId: "checkpoint-run", executionId, datasetItemId: "other" }), /outside its frozen dataset/);
  finishRun(f, "checkpoint-run", executionId, { completedAt: "now" });
  assert.equal(f.state.runs[0].result.itemCount, 1);
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("failed Runs resume from checkpoints and interrupted Runs require explicit recovery", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "resume-run", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  const firstExecution = startRun(f, "resume-run");
  checkpointRunItem(f, "resume-run", firstExecution, "case-1", { content: "saved" });
  f.apply({ type: "FAIL_RUN", runId: "resume-run", executionId: firstExecution, error: "temporary provider error" });
  const secondExecution = "execution-resume-run-2";
  f.apply({ type: "RESUME_RUN", runId: "resume-run", executionId: secondExecution });
  assert.equal(f.state.runs[0].status, "running");
  assert.equal(f.state.runs[0].results.length, 1);
  f.apply({ type: "RECOVER_RUN", runId: "resume-run", executionId: secondExecution, reason: "browser closed" });
  assert.equal(f.state.runs[0].status, "failed");
  assert.equal(f.state.runs[0].results.length, 1);
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("legacy completed Runs preserve their aggregate result without reinterpreting it as checkpoints", () => {
  const state = createFormalExperimentState({
    runs: [{ id: "legacy-run", status: "completed", result: { itemCount: 1, items: [{ answer: "historic" }] } }]
  });
  assert.equal(state.runs[0].checkpointVersion, 0);
  assert.deepEqual(state.runs[0].results, []);
  assert.deepEqual(state.runs[0].result.items, [{ answer: "historic" }]);
});

test("evaluations are attached only to completed Runs and preserve the evaluator value", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "evaluated-run", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  assert.throws(() => f.apply({ type: "EVALUATE_RUN", runId: "evaluated-run", evaluationId: "early-eval", value: { score: 4 } }), /Only a completed run can be evaluated/);
  const executionId = startRun(f, "evaluated-run");
  checkpointRunItem(f, "evaluated-run", executionId, "case-1", { content: "answer" });
  finishRun(f, "evaluated-run", executionId, {});
  f.apply({ type: "EVALUATE_RUN", runId: "evaluated-run", evaluationId: "human-eval", method: "human", value: { score: 4.5, comment: "Bonne réponse" } });
  assert.deepEqual(f.state.evaluations[0].value, { score: 4.5, comment: "Bonne réponse" });
  assert.equal(validateFormalExperimentState(f.state), true);
});

test("recovery fences stale completions and requires explicit retry of an in-flight item", () => {
  const f = fixture();
  f.apply({ type: "PLAN_RUN", runId: "fenced-run", protocolRevisionId: "protocol-1-r1", configurationRevisionId: "cfg-A-r1" });
  const firstExecution = startRun(f, "fenced-run");
  f.apply({ type: "START_RUN_ITEM", runId: "fenced-run", executionId: firstExecution, datasetItemId: "case-1" });
  f.apply({ type: "RECOVER_RUN", runId: "fenced-run", executionId: firstExecution, reason: "tab disappeared" });
  assert.equal(f.state.runs[0].status, "failed");
  assert.deepEqual(f.state.runs[0].indeterminateItemIds, ["case-1"]);
  assert.equal(f.state.runs[0].executionId, null);
  assert.throws(() => f.apply({ type: "RESUME_RUN", runId: "fenced-run", executionId: "unsafe-resume" }), /explicit retry authorization/);
  assert.throws(() => f.apply({ type: "APPEND_RUN_RESULT", runId: "fenced-run", executionId: firstExecution, result: { datasetItemId: "case-1", response: { content: "late" } } }), /execution lease is no longer active/);

  f.apply({ type: "RETRY_RUN_ITEM", runId: "fenced-run", datasetItemId: "case-1" });
  const secondExecution = "execution-fenced-run-2";
  f.apply({ type: "RESUME_RUN", runId: "fenced-run", executionId: secondExecution });
  f.apply({ type: "START_RUN_ITEM", runId: "fenced-run", executionId: secondExecution, datasetItemId: "case-1" });
  assert.throws(() => f.apply({ type: "APPEND_RUN_RESULT", runId: "fenced-run", executionId: firstExecution, result: { datasetItemId: "case-1", response: { content: "stale" } } }), /execution lease is no longer active/);
  assert.throws(() => f.apply({ type: "FAIL_RUN", runId: "fenced-run", executionId: firstExecution, error: "stale failure" }), /execution lease is no longer active/);
  f.apply({ type: "APPEND_RUN_RESULT", runId: "fenced-run", executionId: secondExecution, result: { datasetItemId: "case-1", response: { content: "retried" } } });
  finishRun(f, "fenced-run", secondExecution, {});
  assert.equal(f.state.runs[0].status, "completed");
  assert.deepEqual(f.state.runs[0].indeterminateItemIds, []);
  assert.equal(validateFormalExperimentState(f.state), true);
});
