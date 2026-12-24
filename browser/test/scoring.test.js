import test from "node:test";
import assert from "node:assert/strict";
import { createInferenceProviderRegistry } from "../src/inference/provider-registry.js";
import { createHttpScoringProvider } from "../src/inference/providers/http-scoring.js";
import { buildScoringMessages, scoreTextWithInference } from "../src/inference/scoring.js";
import { scoreExperimentOutput } from "../src/experiments/scoring.js";

const scoringProfile = {
  id: "quality",
  mode: "multilabel",
  criteria: [
    { id: "clarity", label: "Clarté", instructions: "Évalue la clarté.", valueType: "number", scale: { min: 0, max: 1 } },
    { id: "supported", label: "Étayé", instructions: "Le texte apporte-t-il des preuves ?", valueType: "boolean" },
    { id: "category", label: "Catégorie", instructions: "Classe le texte.", valueType: "category", allowedValues: ["weak", "good", "excellent"] }
  ]
};

test("builds evidence-based scoring instructions from product criteria", () => {
  const messages = buildScoringMessages(scoringProfile, "Texte à évaluer.");
  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /clarity \(Clarté\)/);
  assert.match(messages[0].content, /number in \[0, 1\]/);
  assert.match(messages[0].content, /supported \(Ét ayé\)|supported/);
  assert.match(messages[0].content, /weak, good, excellent/);
  assert.equal(messages[1].content, "Texte à évaluer.");
});

test("scores model output through the generic inference registry", async () => {
  const registry = createInferenceProviderRegistry();
  let request;
  registry.register({
    id: "mock-llm",
    tasks: ["llm"],
    execute: async input => {
      request = input;
      return { message: { role: "assistant", content: '{"clarity":0.8,"supported":true,"category":"good"}' } };
    }
  });
  const result = await scoreTextWithInference({
    registry,
    inferenceProfile: { id: "judge", task: "llm", provider: "mock-llm", model: "judge-v1" },
    scoringProfile,
    text: "Réponse évaluée."
  });
  assert.equal(request.profile.provider, "mock-llm");
  assert.equal(request.payload.temperature, 0);
  assert.equal(request.payload.messages[1].content, "Réponse évaluée.");
  assert.deepEqual(result.scores, { clarity: 0.8, supported: true, category: "good" });
  assert.equal(result.profileId, "quality");
  assert.deepEqual(result.provenance, { provider: "mock-llm", model: "judge-v1" });
});

test("supports a dedicated HTTP scoring provider with typed criteria", async () => {
  let request;
  const registry = createInferenceProviderRegistry();
  registry.register(createHttpScoringProvider({
    fetchImpl: async (url, options) => {
      request = { url, body: JSON.parse(options.body), authorization: options.headers.Authorization };
      return { ok: true, status: 200, json: async () => ({ scores: { clarity: 0.7, supported: false, category: "excellent" } }) };
    }
  }));
  const result = await scoreTextWithInference({
    registry,
    inferenceProfile: { id: "remote-scorer", task: "scoring", provider: "http-scoring", baseUrl: "https://scorer.example.test/evaluate", model: "rubric-v1" },
    scoringProfile,
    text: "Réponse évaluée.",
    credential: "test-secret"
  });
  assert.equal(request.url, "https://scorer.example.test/evaluate");
  assert.equal(request.authorization, "Bearer test-secret");
  assert.equal(request.body.mode, "multilabel");
  assert.equal(request.body.criteria.length, 3);
  assert.deepEqual(result.scores, { clarity: 0.7, supported: false, category: "excellent" });
  assert.equal(result.provenance.provider, "http-scoring");
});

test("rejects malformed, incomplete, extra and out-of-range model scores", async () => {
  for (const content of [
    "not-json",
    '{"clarity":0.5,"supported":true}',
    '{"clarity":0.5,"supported":true,"category":"good","extra":1}',
    '{"clarity":1.5,"supported":true,"category":"good"}',
    '{"clarity":0.5,"supported":"yes","category":"good"}',
    '{"clarity":0.5,"supported":true,"category":"unknown"}'
  ]) {
    const registry = createInferenceProviderRegistry();
    registry.register({ id: "mock", tasks: ["llm"], execute: async () => ({ content }) });
    await assert.rejects(() => scoreTextWithInference({
      registry,
      inferenceProfile: { task: "llm", provider: "mock" },
      scoringProfile,
      text: "Réponse."
    }));
  }
});

test("validates the scoring profile and source text before invoking a provider", async () => {
  let called = false;
  const registry = createInferenceProviderRegistry();
  registry.register({ id: "mock", tasks: ["llm"], execute: async () => { called = true; return { content: "{}" }; } });
  await assert.rejects(() => scoreTextWithInference({
    registry, inferenceProfile: { task: "llm", provider: "mock" }, scoringProfile, text: " "
  }), /vide/);
  await assert.rejects(() => scoreTextWithInference({
    registry, inferenceProfile: { task: "llm", provider: "mock" },
    scoringProfile: { mode: "single-label", criteria: [] }, text: "Texte."
  }), /critère/);
  assert.equal(called, false);
});

test("returns run-ready scores and provenance for experiment recording", async () => {
  const registry = createInferenceProviderRegistry();
  registry.register({
    id: "mock-llm", tasks: ["llm"],
    execute: async () => ({ content: '{"clarity":0.9,"supported":true,"category":"excellent"}' })
  });
  const result = await scoreExperimentOutput({
    registry,
    inferenceProfile: { id: "judge", task: "llm", provider: "mock-llm", model: "judge-v1" },
    scoringProfile,
    text: "Texte à évaluer."
  });
  assert.deepEqual(result.scores, { clarity: 0.9, supported: true, category: "excellent" });
  assert.equal(result.scoring.profileId, "quality");
  assert.equal(result.scoring.inferenceProfileId, "judge");
  assert.equal(result.scoring.provenance.provider, "mock-llm");
});
