import test from "node:test";
import assert from "node:assert/strict";
import {
  createInferenceConfiguration, validateInferenceConfiguration,
  resolveConfiguredInferenceTask, assignTaskRoute
} from "../src/inference/configuration.js";

const tasks = [
  { id: "conversation", kind: "llm" },
  { id: "transcription", kind: "transcription" },
  { id: "evaluation", kind: "scoring" }
];
const provider = {
  id: "local-models", name: "Local models", protocol: "openai-compatible",
  baseUrl: "http://127.0.0.1:1234/v1",
  enabledTasks: ["conversation", "evaluation"],
  models: { conversation: "chat-model", evaluation: "judge-model" },
  credentialId: "local-models"
};
const gateway = {
  id: "shared-gateway", name: "Shared gateway", url: "https://gateway.example.test",
  enabledTasks: ["transcription"], models: { transcription: "speech-model" }
};

test("normalizes an empty inference configuration", () => {
  assert.deepEqual(createInferenceConfiguration(), {
    schemaVersion: 1, providers: [], gateways: [], routes: {}
  });
  assert.equal(validateInferenceConfiguration(createInferenceConfiguration(), tasks).valid, true);
});

test("validates providers, gateways and task-specific routes", () => {
  const config = createInferenceConfiguration({
    providers: [provider], gateways: [gateway],
    routes: {
      conversation: { kind: "provider", providerId: "local-models" },
      transcription: { kind: "gateway", gatewayId: "shared-gateway" },
      evaluation: { kind: "provider", providerId: "local-models" }
    }
  });
  assert.deepEqual(validateInferenceConfiguration(config, tasks), { valid: true, errors: [] });
});

test("supports the local Lemonade SystemOne protocol only on loopback", () => {
  const lemonadeProvider = {
    id: "lemonade", name: "Lemonade local", protocol: "lemonade-systemone",
    baseUrl: "http://127.0.0.1:13305", enabledTasks: ["evaluation"],
    models: { evaluation: "FastFlowLM-test" }
  };
  const config = createInferenceConfiguration({
    providers: [lemonadeProvider],
    routes: { evaluation: { kind: "provider", providerId: "lemonade" } }
  });
  assert.deepEqual(validateInferenceConfiguration(config, tasks), { valid: true, errors: [] });
  const resolved = resolveConfiguredInferenceTask({ config, tasks, taskId: "evaluation" });
  assert.equal(resolved.protocol, "lemonade-systemone");
  const remote = createInferenceConfiguration({
    providers: [{ ...lemonadeProvider, baseUrl: "https://lemonade.example" }]
  });
  assert.ok(validateInferenceConfiguration(remote, tasks).errors.some(error => error.includes("HTTP locale")));
});

test("resolves a direct provider and retrieves its credential separately", () => {
  const config = createInferenceConfiguration({
    providers: [provider],
    routes: { conversation: { kind: "provider", providerId: "local-models" } }
  });
  const resolved = resolveConfiguredInferenceTask({
    config, tasks, taskId: "conversation",
    credentials: { "local-models": "secret-from-local-vault" }
  });
  assert.equal(resolved.baseUrl, provider.baseUrl);
  assert.equal(resolved.model, "chat-model");
  assert.equal(resolved.apiKey, "secret-from-local-vault");
  assert.equal(resolved.credentials, "omit");
  assert.equal(JSON.stringify(config).includes("secret-from-local-vault"), false);
});

test("preserves an explicit Anthropic protocol for a proxy provider", () => {
  const anthropicProvider = {
    ...provider, id: "anthropic-proxy", protocol: "anthropic",
    baseUrl: "https://proxy.example.test/v1",
    enabledTasks: ["conversation"], models: { conversation: "claude-model" }
  };
  const config = createInferenceConfiguration({
    providers: [anthropicProvider],
    routes: { conversation: { kind: "provider", providerId: "anthropic-proxy" } }
  });
  const resolved = resolveConfiguredInferenceTask({ config, tasks, taskId: "conversation" });
  assert.equal(resolved.protocol, "anthropic");
  assert.equal(resolved.model, "claude-model");
});

test("resolves a gateway route without exposing an API key", () => {
  const config = createInferenceConfiguration({
    gateways: [gateway],
    routes: { transcription: { kind: "gateway", gatewayId: "shared-gateway" } }
  });
  const resolved = resolveConfiguredInferenceTask({ config, tasks, taskId: "transcription" });
  assert.equal(resolved.baseUrl, gateway.url);
  assert.equal(resolved.model, "speech-model");
  assert.equal(resolved.credentials, "include");
  assert.equal(resolved.apiKey, "");
});

test("rejects insecure remote providers and gateways", () => {
  const badProvider = { ...provider, baseUrl: "http://models.example.test/v1" };
  assert.ok(validateInferenceConfiguration(createInferenceConfiguration({ providers: [badProvider] }), tasks).errors.some(error => error.includes("HTTPS")));
  const badGateway = { ...gateway, url: "http://gateway.example.test" };
  assert.ok(validateInferenceConfiguration(createInferenceConfiguration({ gateways: [badGateway] }), tasks).errors.some(error => error.includes("HTTPS")));
  const queryProvider = { ...provider, baseUrl: "https://models.example.test/v1?token=secret" };
  assert.ok(validateInferenceConfiguration(createInferenceConfiguration({ providers: [queryProvider] }), tasks).errors.some(error => error.includes("paramètres")));
  const queryGateway = { ...gateway, url: "https://gateway.example.test?token=secret" };
  assert.ok(validateInferenceConfiguration(createInferenceConfiguration({ gateways: [queryGateway] }), tasks).errors.some(error => error.includes("HTTPS")));
});

test("rejects routes to missing or unsupported providers", () => {
  const missing = createInferenceConfiguration({ routes: { conversation: { kind: "provider", providerId: "missing" } } });
  assert.ok(validateInferenceConfiguration(missing, tasks).errors.some(error => error.includes("Fournisseur absent")));
  const unsupported = createInferenceConfiguration({
    providers: [provider],
    routes: { transcription: { kind: "provider", providerId: "local-models" } }
  });
  assert.ok(validateInferenceConfiguration(unsupported, tasks).errors.some(error => error.includes("n'est pas activé")));
});

test("rejects route objects with fields from the other route kind", () => {
  const config = createInferenceConfiguration({
    providers: [provider],
    routes: { conversation: { kind: "provider", providerId: "local-models", gatewayId: "shared-gateway" } }
  });
  assert.ok(validateInferenceConfiguration(config, tasks).errors.some(error => error.includes("champ non pris en charge")));
});

test("handles malformed persisted provider and gateway records without throwing", () => {
  assert.deepEqual(createInferenceConfiguration(null), {
    schemaVersion: 1, providers: [], gateways: [], routes: {}
  });
  const config = createInferenceConfiguration({
    providers: [{ ...provider, enabledTasks: "conversation", models: null }],
    gateways: [{ ...gateway, enabledTasks: {}, models: null }],
    routes: {
      conversation: { kind: "provider", providerId: "local-models" },
      transcription: { kind: "gateway", gatewayId: "shared-gateway" }
    }
  });
  const result = validateInferenceConfiguration(config, tasks);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("liste sans doublons")));
});

test("rejects secrets embedded in provider configuration", () => {
  const config = createInferenceConfiguration({
    providers: [{ ...provider, apiKey: "must-not-be-stored" }]
  });
  const result = validateInferenceConfiguration(config, tasks);
  assert.ok(result.errors.some(error => error.includes("secrets ne doivent pas")));
});

test("assigns a task route only when the complete configuration is valid", () => {
  const config = createInferenceConfiguration({ providers: [provider] });
  const assigned = assignTaskRoute(config, "conversation", { kind: "provider", providerId: "local-models" }, tasks);
  assert.equal(assigned.routes.conversation.providerId, "local-models");
  assert.throws(() => assignTaskRoute(config, "transcription", { kind: "provider", providerId: "local-models" }, tasks), /Route refusée/);
});

test("rejects an unconfigured task when resolving a route", () => {
  const config = createInferenceConfiguration({ providers: [provider] });
  assert.throws(() => resolveConfiguredInferenceTask({ config, tasks, taskId: "conversation" }), /Aucune route configurée/);
});
