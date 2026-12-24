import test from "node:test";
import assert from "node:assert/strict";
import { buildScoringMessages, scoreTextWithModel } from "../src/inference/scoring.js";

const profile = {
  id: "quality",
  taskId: "evaluation",
  dimensions: [
    { id: "clarity", label: "Clarity", instructions: "Evaluate clarity.", min: 0, max: 1 },
    { id: "evidence", label: "Evidence", instructions: "Evaluate evidence.", min: 0, max: 1 }
  ]
};

function fetchWithContent(content, inspect = () => {}) {
  return async (url, options) => {
    inspect(url, JSON.parse(options.body));
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { role: "assistant", content } }] })
    };
  };
}

test("builds scoring instructions from arbitrary product dimensions", () => {
  const messages = buildScoringMessages(profile, "A text to evaluate.");
  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /clarity \(Clarity\)/);
  assert.match(messages[0].content, /evidence \(Evidence\)/);
  assert.equal(messages[1].content, "A text to evaluate.");
  assert.doesNotMatch(messages[0].content, /ICARE|\bI-C-A-R-E\b/);
});

test("scores a text with the model and returns the product-defined dimensions", async () => {
  let requested;
  const result = await scoreTextWithModel({
    baseUrl: "https://api.openai.com/v1",
    model: "test-model",
    profile,
    text: "A text to evaluate.",
    fetchImpl: fetchWithContent('{"clarity":0.8,"evidence":0.6}', (url, body) => { requested = { url, body }; })
  });
  assert.equal(requested.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(requested.body.model, "test-model");
  assert.deepEqual(result.scores, { clarity: 0.8, evidence: 0.6 });
  assert.equal(result.profileId, "quality");
  assert.equal(result.taskId, "evaluation");
});

test("supports a product-defined score range other than zero to one", async () => {
  const result = await scoreTextWithModel({
    baseUrl: "https://api.openai.com/v1",
    model: "test-model",
    profile: { id: "rating", dimensions: [{ id: "quality", label: "Quality", instructions: "Rate quality.", min: 1, max: 5 }] },
    text: "A text.",
    fetchImpl: fetchWithContent('{"quality":4}')
  });
  assert.equal(result.scores.quality, 4);
});

test("uses the declared Anthropic protocol when the provider is behind a proxy", async () => {
  let request;
  const result = await scoreTextWithModel({
    baseUrl: "https://proxy.example.test/v1",
    protocol: "anthropic",
    model: "claude-test",
    apiKey: "test-secret",
    profile,
    text: "A text to evaluate.",
    fetchImpl: async (url, options) => {
      request = { url, headers: options.headers, body: JSON.parse(options.body) };
      return { ok: true, json: async () => ({ content: [{ type: "text", text: '{"clarity":0.7,"evidence":0.9}' }] }) };
    }
  });
  assert.equal(request.url, "https://proxy.example.test/v1/messages");
  assert.equal(request.headers["x-api-key"], "test-secret");
  assert.match(request.body.system, /clarity/);
  assert.equal(request.body.messages[0].role, "user");
  assert.deepEqual(result.scores, { clarity: 0.7, evidence: 0.9 });
});

test("rejects a missing dimension and an extra dimension", async () => {
  for (const content of ['{"clarity":0.5}', '{"clarity":0.5,"evidence":0.5,"extra":0.1}']) {
    await assert.rejects(() => scoreTextWithModel({
      baseUrl: "https://api.openai.com/v1", model: "test-model", profile, text: "text",
      fetchImpl: fetchWithContent(content)
    }), /ne correspond pas aux dimensions/);
  }
});

test("rejects scores outside the configured range and non-numeric scores", async () => {
  for (const content of ['{"clarity":1.1,"evidence":0.5}', '{"clarity":"0.8","evidence":0.5}']) {
    await assert.rejects(() => scoreTextWithModel({
      baseUrl: "https://api.openai.com/v1", model: "test-model", profile, text: "text",
      fetchImpl: fetchWithContent(content)
    }), /Score invalide/);
  }
});

test("rejects invalid JSON and non-object responses", async () => {
  for (const content of ["not json", "[]", "null"]) {
    await assert.rejects(() => scoreTextWithModel({
      baseUrl: "https://api.openai.com/v1", model: "test-model", profile, text: "text",
      fetchImpl: fetchWithContent(content)
    }), /JSON invalide|objet JSON/);
  }
});

test("validates the profile and source text before contacting a provider", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; throw new Error("should not be called"); };
  await assert.rejects(() => scoreTextWithModel({
    baseUrl: "https://api.openai.com/v1", model: "test-model", profile, text: " "
    , fetchImpl
  }), /texte à évaluer est vide/);
  await assert.rejects(() => scoreTextWithModel({
    baseUrl: "https://api.openai.com/v1", model: "test-model",
    profile: { id: "bad", dimensions: [] }, text: "text", fetchImpl
  }), /au moins une dimension/);
  assert.equal(called, false);
});
