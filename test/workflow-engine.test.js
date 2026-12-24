import test from "node:test";
import assert from "node:assert/strict";
import {
  validateWorkflow, evaluateCondition, executeWorkflow,
  collectIncludedWorkflowContext, workflowOutputType
} from "../src/workflow-engine.js";

test("validates workflow references and compatible typed connections", () => {
  const workflow = {
    schemaVersion: 1, start: "score",
    steps: [
      { id: "score", type: "score", input: "userMessage", next: "model" },
      { id: "model", type: "model", input: "score", next: "output" },
      { id: "output", type: "output", input: "model" }
    ]
  };
  assert.equal(validateWorkflow(workflow), true);
  assert.equal(workflowOutputType({ type: "score" }), "ScoreReport");
  assert.throws(() => validateWorkflow({
    schemaVersion: 1, start: "score",
    steps: [{ id: "score", type: "score", next: "missing" }]
  }), /étape inconnue/);
  assert.throws(() => validateWorkflow({
    schemaVersion: 1, start: "score",
    steps: [
      { id: "score", type: "score", next: "transform" },
      { id: "transform", type: "transform", input: "score" }
    ]
  }), /Connexion incompatible/);
});

test("rejects an empty workflow and an unknown start node", () => {
  assert.throws(() => validateWorkflow({ schemaVersion: 1, steps: [] }), /steps non vides/);
  assert.throws(() => validateWorkflow({
    schemaVersion: 1, start: "missing", steps: [{ id: "start", type: "output" }]
  }), /Étape de départ inconnue/);
});

test("executes typed steps in order and exposes their outputs", async () => {
  const workflow = {
    schemaVersion: 1, start: "score",
    steps: [
      { id: "score", type: "score", input: "userMessage", next: "model" },
      { id: "model", type: "model", input: "score", next: "final" },
      { id: "final", type: "output", input: "model", include: ["score"] }
    ]
  };
  const order = [];
  const result = await executeWorkflow(workflow, {
    context: { userMessage: "hello" },
    executors: {
      score: async ({ input }) => { order.push("score"); return { clarity: 0.8, source: input }; },
      model: async ({ input }) => { order.push("model"); return { received: input }; },
      output: async ({ input, context }) => ({ response: input, includedScore: context.score })
    }
  });
  assert.deepEqual(order, ["score", "model"]);
  assert.equal(result.values.model.received.clarity, 0.8);
  assert.equal(result.values.final.includedScore.clarity, 0.8);
  assert.equal(result.trace.length, 3);
});

test("conditions select branches and reject unsupported operators", async () => {
  assert.equal(evaluateCondition({ path: "score.clarity", operator: "gte", value: 0.5 }, { score: { clarity: 0.8 } }), true);
  const workflow = {
    schemaVersion: 1, start: "check",
    steps: [
      { id: "check", type: "condition", condition: { path: "flag" }, onTrue: "yes", onFalse: "no" },
      { id: "yes", type: "output" },
      { id: "no", type: "output" }
    ]
  };
  const result = await executeWorkflow(workflow, {
    context: { flag: true }, executors: { output: async ({ step }) => step.id }
  });
  assert.equal(result.trace[0].result, true);
  assert.equal(result.trace[1].stepId, "yes");
  assert.throws(() => evaluateCondition({ path: "x", operator: "eval" }, {}), /interdit/);
});

test("collects only explicitly included workflow context paths", () => {
  const result = collectIncludedWorkflowContext(
    { include: ["profile", "scores.user"] },
    { profile: { id: "p1" }, scores: { user: { clarity: 0.5 } }, secret: "not included" }
  );
  assert.deepEqual(result, [
    { key: "profile", value: { id: "p1" } },
    { key: "scores.user", value: { clarity: 0.5 } }
  ]);
});

test("skips disabled steps and follows their declared transition", async () => {
  const workflow = {
    schemaVersion: 1, start: "disabled",
    steps: [
      { id: "disabled", type: "model", enabled: false, next: "output" },
      { id: "output", type: "output" }
    ]
  };
  const result = await executeWorkflow(workflow, { executors: { output: async () => "done" } });
  assert.equal(result.trace[0].status, "skipped");
  assert.equal(result.trace[1].result, "done");
});

test("reports executor failures and follows an explicit error edge", async () => {
  const workflow = {
    schemaVersion: 1, start: "model",
    steps: [
      { id: "model", type: "model", onError: "fallback" },
      { id: "fallback", type: "output" }
    ]
  };
  const result = await executeWorkflow(workflow, {
    executors: {
      model: async () => { throw new Error("provider down"); },
      output: async () => "fallback result"
    }
  });
  assert.equal(result.trace[0].status, "error");
  assert.equal(result.trace[1].result, "fallback result");
});

test("detects repeated workflow loops", async () => {
  const workflow = {
    schemaVersion: 1, start: "loop",
    steps: [{ id: "loop", type: "condition", condition: { path: "flag" }, onTrue: "loop", onFalse: null }]
  };
  await assert.rejects(() => executeWorkflow(workflow, { context: { flag: true } }), /Boucle du workflow détectée/);
});
