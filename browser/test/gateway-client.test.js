import test from "node:test";
import assert from "node:assert/strict";
import { createGatewayClient, readGatewayManifest } from "../src/gateways/client.js";

const route = {
  mode: "gateway", ready: true, gatewayId: "gateway:machine:" + "a".repeat(64) + ":edge",
  machineId: "machine:" + "a".repeat(64), capabilityId: "llm-inference",
  contractVersion: "1.0.0", manifestRevision: "42",
  endpoints: ["https://gateway.example.test", "https://gateway.example.test/base"],
  models: [{ id: "model-a" }], selectedModelId: "model-a"
};
const requestId = "request-12345678";

function response(status, envelope) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => null },
    text: async () => JSON.stringify(envelope)
  };
}

test("invokes the exact gateway capability, model and idempotency key without storing tokens", async () => {
  let call;
  const events = [];
  const client = createGatewayClient({
    endpoint: "https://gateway.example.test/base",
    getSessionToken: async () => "ephemeral-session-token",
    onTrace: event => events.push(event),
    fetchImpl: async (url, options) => {
      call = { url, options };
      return response(200, { protocolVersion: 1, requestId, status: "succeeded", result: { text: "ok" } });
    }
  });
  const result = await client.invoke(route, { operation: "generate", input: { prompt: "hello" }, requestId });
  assert.equal(call.url, "https://gateway.example.test/base/v1/capabilities/llm-inference/invoke");
  assert.equal(call.options.headers["Idempotency-Key"], requestId);
  assert.equal(call.options.headers.Authorization, "Bearer ephemeral-session-token");
  assert.equal(call.options.credentials, "omit");
  assert.equal(JSON.stringify(events).includes("ephemeral-session-token"), false);
  assert.equal(result.result.text, "ok");
  assert.equal(events.at(-1).gatewayId, route.gatewayId);
});

test("rejects a selected model that is not in the exact gateway catalogue", async () => {
  const client = createGatewayClient({
    endpoint: "https://gateway.example.test",
    getSessionToken: async () => "token",
    fetchImpl: async () => { throw new Error("must not dispatch"); }
  });
  await assert.rejects(client.invoke({ ...route, selectedModelId: "other-model" }, {
    operation: "generate", input: {}, requestId
  }), /n'appartient pas au catalogue/);
});

test("rejects malformed or non-ready routes before network access", async () => {
  const client = createGatewayClient({
    endpoint: "https://gateway.example.test",
    getSessionToken: async () => "token",
    fetchImpl: async () => { throw new Error("must not dispatch"); }
  });
  await assert.rejects(client.invoke({ ...route, ready: false }, {
    operation: "generate", input: {}, requestId
  }), /authentifiée et prête/);
});

test("reports remote errors without exposing session credentials", async () => {
  const events = [];
  const client = createGatewayClient({
    endpoint: "https://gateway.example.test",
    getSessionToken: async () => "secret-token",
    onTrace: event => events.push(event),
    fetchImpl: async () => response(200, {
      protocolVersion: 1, requestId, status: "failed",
      error: { code: "MODEL_UNAVAILABLE", message: "No model", retryable: true }
    })
  });
  await assert.rejects(client.invoke(route, { operation: "generate", input: {}, requestId }), error => {
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    assert.equal(error.retryable, true);
    return true;
  });
  assert.equal(JSON.stringify(events).includes("secret-token"), false);
});

test("rejects a mismatched request id in the response envelope", async () => {
  const client = createGatewayClient({
    endpoint: "https://gateway.example.test",
    getSessionToken: async () => "token",
    fetchImpl: async () => response(200, {
      protocolVersion: 1, requestId: "other-request", status: "succeeded", result: {}
    })
  });
  await assert.rejects(client.invoke(route, { operation: "generate", input: {}, requestId }), /enveloppe de réponse invalide/);
});

test("requires HTTPS outside loopback and excludes secrets from endpoint URLs", () => {
  assert.throws(() => createGatewayClient({
    endpoint: "http://gateway.example.test", getSessionToken: async () => "token"
  }), /HTTPS/);
  assert.throws(() => createGatewayClient({
    endpoint: "https://user:pass@gateway.example.test", getSessionToken: async () => "token"
  }), /informations interdites/);
});

test("selects the endpoint from the exact trusted gateway route when no fixed endpoint is configured", async () => {
  let requestedUrl;
  const client = createGatewayClient({
    getSessionToken: async () => "token",
    fetchImpl: async url => {
      requestedUrl = url;
      return response(200, { protocolVersion: 1, requestId, status: "succeeded", result: {} });
    }
  });
  await client.invoke({ ...route, endpoints: ["https://alpha.example.test/gateway"] }, {
    operation: "generate", input: {}, requestId
  });
  assert.equal(requestedUrl, "https://alpha.example.test/gateway/v1/capabilities/llm-inference/invoke");
});

test("refuses a fixed endpoint that is not part of the verified gateway identity", async () => {
  const client = createGatewayClient({
    endpoint: "https://attacker.example.test",
    getSessionToken: async () => "token",
    fetchImpl: async () => { throw new Error("must not dispatch"); }
  });
  await assert.rejects(client.invoke({
    ...route, endpoints: ["https://gateway.example.test"]
  }, { operation: "generate", input: {}, requestId }), /n'appartient pas aux endpoints vérifiés/);
});

test("enforces response limits while consuming a streamed body", async () => {
  const client = createGatewayClient({
    endpoint: "https://gateway.example.test",
    getSessionToken: async () => "token",
    maxResponseBytes: 1024,
    fetchImpl: async () => new Response("x".repeat(2048), { status: 200 })
  });
  await assert.rejects(client.invoke(route, {
    operation: "generate", input: {}, requestId
  }), /supérieure à la limite/);
});

test("bounds gateway manifest streams before parsing or signature verification", async () => {
  const gatewayRoute = {
    mode: "gateway",
    gatewayId: route.gatewayId,
    machineId: route.machineId,
    ownerIdentityId: "participant:owner",
    endpoints: ["https://gateway.example.test"]
  };
  await assert.rejects(readGatewayManifest(gatewayRoute, {
    getSessionToken: async () => "token",
    fetchImpl: async () => new Response("x".repeat(300_000), { status: 200 })
  }), /supérieur à la limite/);
});

test("does not allow a configured endpoint when the gateway has no verified endpoints", async () => {
  const client = createGatewayClient({
    endpoint: "https://attacker.example.test",
    getSessionToken: async () => "token",
    fetchImpl: async () => { throw new Error("must not dispatch"); }
  });
  await assert.rejects(client.invoke({
    ...route, endpoints: []
  }, { operation: "generate", input: {}, requestId }), /n'appartient pas aux endpoints vérifiés/);
});
