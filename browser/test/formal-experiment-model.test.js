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
  f.apply({ type: "START_RUN", runId: "run-original" });
  f.apply({ type: "FINISH_RUN", runId: "run-original", result: { answer: "original" } });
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
  f.apply({ type: "START_RUN", runId: "run-1" });
  f.apply({ type: "FINISH_RUN", runId: "run-1", result: { ok: true } });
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
