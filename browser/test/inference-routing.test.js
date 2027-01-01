import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultInferenceRouting,
  normalizeInferenceRouting,
  resolveInferenceRoute,
  acknowledgeDirectCredentialExposure,
  revokeDirectCredentialExposure
} from "../src/inference/routing.js";

const directProfile = {
  id: "local-openai",
  task: "llm",
  provider: "openai-compatible",
  baseUrl: "https://api.provider.example/v1",
  model: "model-a",
  credentialRef: "provider-key:machine-profile"
};

test("direct credentials are explicitly classified as browser-exposed and require acknowledgement", () => {
  const routing = createDefaultInferenceRouting();
  const route = resolveInferenceRoute({
    task: "llm",
    routing: {
      ...routing,
      routes: { ...routing.routes, llm: { mode: "direct", profileId: "local-openai" } }
    },
    profiles: [directProfile]
  });
  assert.equal(route.security.credentialExposure, "browser");
  assert.equal(route.security.requiresAcknowledgement, true);
  assert.match(route.security.warning, /contexte navigateur/);
});

test("explicit direct credential acknowledgement is persisted in routing and can be revoked", () => {
  const routing = {
    ...createDefaultInferenceRouting(),
    routes: { ...createDefaultInferenceRouting().routes, llm: { mode: "direct", profileId: "local-openai" } }
  };
  const acknowledged = acknowledgeDirectCredentialExposure(routing, "llm");
  const route = resolveInferenceRoute({ task: "llm", routing: acknowledged, profiles: [directProfile] });
  assert.equal(route.security.requiresAcknowledgement, false);
  assert.equal(route.security.acknowledged, true);
  const revoked = revokeDirectCredentialExposure(acknowledged, "llm");
  const revokedRoute = resolveInferenceRoute({ task: "llm", routing: revoked, profiles: [directProfile] });
  assert.equal(revokedRoute.security.requiresAcknowledgement, true);
});

test("direct local engines without provider credentials do not trigger a secret exposure warning", () => {
  const profile = { ...directProfile, baseUrl: "http://localhost:1234/v1", credentialRef: null };
  const route = resolveInferenceRoute({
    task: "llm",
    routing: createDefaultInferenceRouting(),
    profiles: [profile]
  });
  assert.equal(route.security.credentialExposure, "none");
  assert.equal(route.security.requiresAcknowledgement, false);
  assert.equal(route.security.warning, null);
});

test("gateway routes isolate provider credentials and use no ambient browser cookies", () => {
  const routing = {
    ...createDefaultInferenceRouting(),
    gateways: [{
      id: "personal",
      name: "Personal gateway",
      baseUrl: "http://127.0.0.1:43821",
      capabilities: ["llm"]
    }],
    routes: {
      ...createDefaultInferenceRouting().routes,
      llm: { mode: "gateway", gatewayId: "personal" }
    }
  };
  const route = resolveInferenceRoute({ task: "llm", routing });
  assert.equal(route.security.credentialExposure, "gateway");
  assert.equal(route.security.requiresAcknowledgement, false);
  assert.equal(route.credentials, "omit");
});

test("gateway HTTP endpoints require a literal loopback IP while direct local engines may use localhost", () => {
  const routing = {
    ...createDefaultInferenceRouting(),
    gateways: [{
      id: "personal",
      name: "Personal gateway",
      baseUrl: "http://localhost:43821",
      capabilities: ["llm"]
    }],
    routes: {
      ...createDefaultInferenceRouting().routes,
      llm: { mode: "gateway", gatewayId: "personal" }
    }
  };
  assert.throws(() => resolveInferenceRoute({ task: "llm", routing }), /loopback littéral/);
});
