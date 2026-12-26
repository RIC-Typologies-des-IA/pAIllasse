import test from "node:test";
import assert from "node:assert/strict";
import { executeExperimentDataset } from "../src/experiments/run-executor.js";
const profile = { id: "local-test", label: "Local test", task: "llm", provider: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen-test", credentialRef: "provider-key:local-test" };
test("executes every dataset item with the frozen profile, prompt, parameters and credential", async () => {
  const calls = [];
  const result = await executeExperimentDataset({
    configurationRevision: { content: { inferenceProfile: profile, systemPrompt: "Be concise.", parameters: { temperature: 0.2, max_tokens: 80 } } },
    datasetRevision: { items: [{ id: "case-1", payload: { input: "One" } }, { id: "case-2", payload: { messages: [{ role: "user", content: "Two" }] } }] },
    registry: { execute: async input => { calls.push(input); return { role: "assistant", content: "ok" }; } },
    resolveCredential: async value => value.credentialRef === profile.credentialRef ? "secret" : ""
  });
  assert.equal(result.itemCount, 2);
  assert.deepEqual(result.items.map(item => item.datasetItemId), ["case-1", "case-2"]);
  assert.equal(calls[0].providerId, "openai-compatible");
  assert.equal(calls[0].credential, "secret");
  assert.deepEqual(calls[0].payload.messages, [{ role: "system", content: "Be concise." }, { role: "user", content: "One" }]);
  assert.equal(calls[0].payload.temperature, 0.2);
  assert.equal(calls[0].payload.max_tokens, 80);
  const overridden = await executeExperimentDataset({
    configurationRevision: { content: { inferenceProfile: profile, parameters: { temperature: 0.8 } } },
    datasetRevision: { items: [{ id: "case-3", payload: { input: "Three" } }] },
    effectiveParameters: { temperature: 0.1 },
    registry: { execute: async input => { assert.equal(input.payload.temperature, 0.1); return { content: "ok" }; } }
  });
  assert.equal(overridden.itemCount, 1);
});
test("rejects incomplete execution contracts before calling a provider", async () => {
  let called = false;
  const registry = { execute: async () => { called = true; } };
  await assert.rejects(() => executeExperimentDataset({ configurationRevision: { content: {} }, datasetRevision: { items: [{ id: "case", payload: { input: "x" } }] }, registry }), /Profil d'inférence invalide/);
  await assert.rejects(() => executeExperimentDataset({ configurationRevision: { content: { inferenceProfile: profile } }, datasetRevision: { items: [] }, registry }), /non-empty Dataset/);
  await assert.rejects(() => executeExperimentDataset({ configurationRevision: { content: { inferenceProfile: { ...profile, task: "transcription" } } }, datasetRevision: { items: [{ id: "case", payload: { input: "x" } }] }, registry }), /require an LLM/);
  assert.equal(called, false);
});
test("rejects unsupported inference parameters and invalid dataset message shapes", async () => {
  const registry = { execute: async () => ({ content: "ok" }) };
  await assert.rejects(() => executeExperimentDataset({ configurationRevision: { content: { inferenceProfile: profile, parameters: { apiKey: "bad" } } }, datasetRevision: { items: [{ id: "case", payload: { input: "x" } }] }, registry }), /Unsupported inference parameter/);
  await assert.rejects(() => executeExperimentDataset({ configurationRevision: { content: { inferenceProfile: profile } }, datasetRevision: { items: [{ id: "case", payload: { nonsense: true } }] }, registry }), /must contain messages, input, or content/);
});

test("checkpoints each item and resumes without repeating completed items", async () => {
  const calls = [];
  const checkpoints = [];
  const result = await executeExperimentDataset({
    configurationRevision: { content: { inferenceProfile: profile } },
    datasetRevision: { items: [{ id: "one", payload: { input: "One" } }, { id: "two", payload: { input: "Two" } }] },
    completedItems: [{ datasetItemId: "one", response: { content: "saved" } }],
    registry: { execute: async input => { calls.push(input.payload.messages.at(-1).content); return { content: "new" }; } },
    onItemResult: async item => checkpoints.push(item)
  });
  assert.deepEqual(calls, ["Two"]);
  assert.deepEqual(checkpoints.map(item => item.datasetItemId), ["two"]);
  assert.equal(result.itemCount, 2);
});
test("aborts an in-flight execution without returning a successful result", async () => {
  const controller = new AbortController();
  const result = executeExperimentDataset({
    configurationRevision: { content: { inferenceProfile: profile } },
    datasetRevision: { items: [{ id: "one", payload: { input: "One" } }] },
    registry: { execute: async () => { controller.abort(); return { content: "late" }; } },
    signal: controller.signal
  });
  await assert.rejects(result, { name: "AbortError" });
});
