import test from "node:test";
import assert from "node:assert/strict";
import {
  INFERENCE_TASKS,
  normalizeInferenceTask,
  normalizeScoringResult,
  validateScoringCriteria
} from "../src/inference/contracts.js";
import { normalizeInferenceRouting, resolveInferenceRoute } from "../src/inference/routing.js";
import { createInferenceProviderRegistry } from "../src/inference/provider-registry.js";

const criteria = [
  { id: "quality", label: "Qualité", instructions: "Évaluer la qualité.", scale: { min: 0, max: 1 } },
  { id: "coherence", label: "Cohérence", instructions: "Évaluer la cohérence.", scale: { min: 0, max: 1 } }
];

test("définit trois tâches génériques et conserve les alias historiques", () => {
  assert.deepEqual(INFERENCE_TASKS, ["llm", "transcription", "scoring"]);
  assert.equal(normalizeInferenceTask("text"), "llm");
  assert.equal(normalizeInferenceTask("audio"), "transcription");
  assert.throws(() => normalizeInferenceTask("unregistered-product-task"), /Tâche d'inférence inconnue/);
});

test("valide un nombre quelconque de critères de scoring sans dimension réservée", () => {
  assert.deepEqual(validateScoringCriteria(criteria).map(item => item.id), ["quality", "coherence"]);
  assert.deepEqual(normalizeScoringResult({ scores: { quality: 0.8, coherence: 0.4 } }, criteria), {
    quality: 0.8,
    coherence: 0.4
  });
  assert.throws(() => validateScoringCriteria([criteria[0], criteria[0]]), /dupliqué/);
  assert.deepEqual(normalizeScoringResult({ scores: { quality: 3, coherence: 4 } }, [
    { ...criteria[0], scale: { min: 0, max: 5 } },
    { ...criteria[1], scale: { min: 0, max: 5 } }
  ]), { quality: 3, coherence: 4 });
  assert.deepEqual(normalizeScoringResult({ scores: { accepted: true, category: "strong" } }, [
    { id: "accepted", label: "Accepté", instructions: "Oui ou non.", valueType: "boolean" },
    { id: "category", label: "Catégorie", instructions: "Classer.", valueType: "category", allowedValues: ["weak", "strong"] }
  ]), { accepted: true, category: "strong" });
  assert.throws(() => normalizeScoringResult({ scores: { quality: 1.1, coherence: 0.4 } }, criteria), /Score numérique invalide/);
  assert.throws(() => normalizeScoringResult({ scores: { quality: 0.8 } }, criteria), /absente/);
});

test("normalise les routes directes et les anciennes routes audio", () => {
  const config = normalizeInferenceRouting({
    routes: { llm: "direct", audio: "gateway-2", scoring: "direct" },
    gateways: [{ id: 2, name: "Audio", url: "https://gateway.example/v1", capabilities: ["audio"] }]
  });
  assert.deepEqual(config.routes.transcription, { mode: "gateway", gatewayId: "2" });
  assert.deepEqual(config.gateways[0].capabilities, ["transcription"]);
});

test("résout un profil direct et une Gateway selon les capacités déclarées", () => {
  const routing = {
    routes: {
      llm: { mode: "direct", profileId: "llm-local" },
      transcription: { mode: "gateway", gatewayId: "speech" },
      scoring: { mode: "direct", profileId: "score-local" }
    },
    gateways: [{ id: "speech", name: "Speech", baseUrl: "https://speech.example/v1", capabilities: ["transcription"] }]
  };
  const profiles = [
    { id: "llm-local", task: "llm", provider: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "model-a" },
    { id: "score-local", task: "scoring", provider: "lemonade-systemone", baseUrl: "http://127.0.0.1:13305/v1", model: "flm-a" }
  ];
  assert.equal(resolveInferenceRoute({ task: "llm", routing, profiles }).credentials, "omit");
  assert.equal(resolveInferenceRoute({ task: "scoring", routing, profiles }).provider, "lemonade-systemone");
  const gateway = resolveInferenceRoute({ task: "audio", routing, profiles });
  assert.equal(gateway.task, "transcription");
  assert.equal(gateway.credentials, "include");
});

test("refuse les routes vers une Gateway qui ne déclare pas la tâche", () => {
  const routing = {
    routes: { llm: { mode: "gateway", gatewayId: "g1" } },
    gateways: [{ id: "g1", name: "Audio only", baseUrl: "https://gateway.example", capabilities: ["transcription"] }]
  };
  assert.throws(() => resolveInferenceRoute({ task: "llm", routing }), /ne déclare pas la capacité llm/);
});

test("refuse les endpoints distants en HTTP et les identifiants dans les URL", () => {
  const profiles = [{ id: "unsafe", task: "llm", provider: "openai-compatible", baseUrl: "http://api.example/v1" }];
  assert.throws(() => resolveInferenceRoute({ task: "llm", profiles }), /HTTPS hors boucle locale/);
  const unsafe = [{ id: "unsafe", task: "llm", provider: "openai-compatible", baseUrl: "https://user:pass@api.example/v1" }];
  assert.throws(() => resolveInferenceRoute({ task: "llm", profiles: unsafe }), /identifiants/);
});

test("le registre refuse les doublons et les tâches non supportées", async () => {
  const registry = createInferenceProviderRegistry();
  const provider = { id: "demo", tasks: ["llm"], execute: async ({ payload }) => payload };
  registry.register(provider);
  assert.throws(() => registry.register(provider), /déjà enregistré/);
  await assert.rejects(() => registry.execute({ providerId: "demo", task: "scoring", payload: "x" }), /ne prend pas en charge/);
  assert.equal(await registry.execute({ providerId: "demo", task: "llm", payload: "ok" }), "ok");
});

test("le registre découvre les modèles uniquement si le fournisseur l'expose", async () => {
  const registry = createInferenceProviderRegistry();
  registry.register({ id: "catalog", tasks: ["llm"], execute: async () => null, discoverModels: async () => ["model-a"] });
  assert.deepEqual(await registry.discover({ providerId: "catalog", task: "llm" }), ["model-a"]);
  registry.register({ id: "no-catalog", tasks: ["llm"], execute: async () => null });
  await assert.rejects(() => registry.discover({ providerId: "no-catalog", task: "llm" }), /ne propose pas/);
});
