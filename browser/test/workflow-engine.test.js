import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  collectIncludedWorkflowContext,
  DEFAULT_WORKFLOW,
  evaluateCondition,
  executeWorkflow,
  loadWorkflow,
  saveWorkflow,
  validateWorkflow,
  workflowOutputType,
  workflowStorageKey
} from "../src/workflows/engine.js";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";

test("default workflow is typed and independent of a product scoring rubric", () => {
  assert.equal(validateWorkflow(DEFAULT_WORKFLOW), true);
  assert.deepEqual(DEFAULT_WORKFLOW.steps.map(step => step.type), ["score", "model", "score", "output"]);
  assert.equal(DEFAULT_WORKFLOW.steps[1].input, "userMessage");
  assert.equal(DEFAULT_WORKFLOW.steps[1].include, undefined);
  assert.equal(workflowOutputType({ type: "score" }), "ScoreReport");
  assert.equal(workflowOutputType({ type: "model" }), "LLMResponse");
});

test("executes score, model and output steps in order with explicit context injection", async () => {
  const workflow = structuredClone(DEFAULT_WORKFLOW);
  workflow.steps.find(step => step.id === "model").include = ["score-user"];
  const order = [];
  const scoreReport = { scores: { quality: 0.8, relevance: 0.7 } };
  const result = await executeWorkflow(workflow, {
    context: { userMessage: "texte" },
    executors: {
      score: async ({ input }) => { order.push("score"); return { ...scoreReport, input }; },
      model: async ({ input, context }) => {
        order.push("model");
        assert.deepEqual(collectIncludedWorkflowContext(workflow.steps[1], context), [{ key: "score-user", value: resultValue }]);
        return { content: "réponse", received: input };
      },
      output: async ({ input, context }) => ({ content: input, included: collectIncludedWorkflowContext(workflow.steps[3], context) })
    }
  });
  assert.deepEqual(order, ["score", "model", "score"]);
  assert.equal(result.values.model.content, "réponse");
  assert.equal(result.values.finalize.content.content, "réponse");
  function unused() {}
  const resultValue = result.values["score-user"];
  assert.equal(resultValue.scores.quality, 0.8);
});

test("conditions select branches and unsafe operators are rejected", async () => {
  assert.equal(evaluateCondition({ path: "score.quality", operator: "gte", value: 0.5 }, { score: { quality: 0.8 } }), true);
  const workflow = {
    schemaVersion: 1,
    start: "check",
    steps: [
      { id: "check", type: "condition", condition: { path: "flag" }, onTrue: "yes", onFalse: "no" },
      { id: "yes", type: "output", input: "answer" },
      { id: "no", type: "output", input: "answer" }
    ]
  };
  const result = await executeWorkflow(workflow, { context: { flag: true, answer: "ok" }, executors: { output: async ({ input }) => input } });
  assert.equal(result.trace[0].result, true);
  assert.equal(result.values.yes, "ok");
  assert.throws(() => evaluateCondition({ path: "x", operator: "eval" }, {}), /interdit/);
});

test("rejects unknown starts, targets, types and incompatible dataflow", () => {
  assert.throws(() => validateWorkflow({ schemaVersion: 1, start: "missing", steps: [{ id: "a", type: "model" }] }), /départ inconnue/);
  assert.throws(() => validateWorkflow({ schemaVersion: 1, steps: [{ id: "a", type: "model", next: "missing" }] }), /étape inconnue/);
  assert.throws(() => validateWorkflow({ schemaVersion: 1, steps: [{ id: "a", type: "unsafe" }] }), /non autorisé/);
  assert.throws(() => validateWorkflow({
    schemaVersion: 1,
    steps: [
      { id: "document", type: "tool", input: "userMessage", next: "score" },
      { id: "score", type: "score", input: "document" }
    ]
  }), /Connexion incompatible/);
});

test("skips disabled steps, follows error routes and enforces execution limits", async () => {
  const disabled = { schemaVersion: 1, start: "a", steps: [
    { id: "a", type: "model", enabled: false, next: "b" },
    { id: "b", type: "output", input: "message" }
  ] };
  const skipped = await executeWorkflow(disabled, { context: { message: "ok" }, executors: { output: async ({ input }) => input } });
  assert.equal(skipped.trace[0].status, "skipped");
  assert.equal(skipped.values.b, "ok");

  const errorRoute = { schemaVersion: 1, start: "model", steps: [
    { id: "model", type: "model", input: "message", onError: "fallback" },
    { id: "fallback", type: "output", input: "message" }
  ] };
  const recovered = await executeWorkflow(errorRoute, { context: { message: "fallback" }, executors: {
    model: async () => { throw new Error("offline"); },
    output: async ({ input }) => input
  } });
  assert.equal(recovered.values.fallback, "fallback");
  assert.equal(recovered.trace[0].status, "error");

  const loop = { schemaVersion: 1, start: "loop", steps: [{ id: "loop", type: "condition", condition: { path: "flag" }, onTrue: "loop", onFalse: null }] };
  await assert.rejects(() => executeWorkflow(loop, { context: { flag: true }, maxSteps: 5 }), /Boucle du workflow|Limite d’étapes/);
});

test("persists workflows by product and project", async () => {
  const db = await openPaillasseDatabase({ name: "workflow-test-" + crypto.randomUUID() });
  const workflow = structuredClone(DEFAULT_WORKFLOW);
  workflow.steps[0].include = ["model"];
  await saveWorkflow(db, "org.ric.product-a", "project-1", workflow);
  const loaded = await loadWorkflow(db, "org.ric.product-a", "project-1");
  assert.deepEqual(loaded, workflow);
  assert.deepEqual(await loadWorkflow(db, "org.ric.product-b", "project-1"), DEFAULT_WORKFLOW);
  assert.equal(workflowStorageKey("project-1"), "workflow:project-1");
  assert.throws(() => workflowStorageKey(""), /projet/);
  await assert.rejects(() => saveWorkflow(db, "org.ric.product-a", "project-2", { schemaVersion: 1, steps: [{ id: "x", type: "model", next: "missing" }] }), /inconnue/);
  db.close();
});
