import test from "node:test";
import assert from "node:assert/strict";
import { createGatewayRequestHandler } from "../src/gateways/server.js";

const machineId = "machine:" + "d".repeat(64);
const identity = {
  machineId, localId: "edge", gatewayId: "gateway:" + machineId + ":edge",
  ownerIdentityId: "participant:owner", name: "Edge gateway"
};
const manifest = {
  manifestRevision: "v9",
  capabilities: [{ id: "llm-inference", contractVersion: "1.0.0",
    operations: ["generate"], models: [{ id: "model-a" }] }]
};
const body = {
  protocolVersion: 1, requestId: "request-12345678", operation: "generate",
  contractVersion: "1.0.0", manifestRevision: "v9", modelId: "model-a",
  input: { prompt: "hello" }
};
const request = (payload = body, requestId = body.requestId) => new Request(
  "https://gateway.example.test/v1/capabilities/llm-inference/invoke", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": requestId },
    body: JSON.stringify(payload)
  }
);

function server(overrides = {}) {
  const calls = [];
  const handler = createGatewayRequestHandler({
    identity, getManifest: async () => manifest,
    createIdentityProof: async challenge => ({ challenge }),
    authenticateRequest: async () => ({
      authenticated: true, identityId: "participant:client",
      grants: [{ capabilityId: "llm-inference", grantId: "grant-1", active: true }]
    }),
    capabilityHandlers: {
      "llm-inference": { invoke: async args => { calls.push(args); return { text: "ok" }; } }
    },
    ...overrides
  });
  return { handler, calls };
}

test("serves machine-bound gateway metadata and a nonce challenge proof", async () => {
  const { handler } = server();
  const metadata = await handler(new Request("https://gateway.example.test/.well-known/paillasse-gateway"));
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).gatewayId, identity.gatewayId);
  const proof = await handler(new Request("https://gateway.example.test/v1/identity/proof", {
    method: "POST", body: JSON.stringify({
      protocolVersion: 1, nonce: "nonce-123456789012345", endpoint: "https://gateway.example.test",
      gatewayId: identity.gatewayId
    })
  }));
  assert.equal(proof.status, 200);
  assert.equal((await proof.json()).proof.challenge.nonce, "nonce-123456789012345");
});

test("enforces authentication, capability grants, manifest revision and exact model catalog", async () => {
  const { handler } = server({
    authenticateRequest: async () => ({ authenticated: true, identityId: "participant:x", grants: [] })
  });
  const denied = await handler(request());
  assert.equal((await denied.json()).error.code, "CAPABILITY_FORBIDDEN");
  const mismatch = await handler(request({ ...body, requestId: "request-mismatch-1234", manifestRevision: "old" }, "request-mismatch-1234"));
  assert.equal((await mismatch.json()).error.code, "CONTRACT_MISMATCH");
  const authorized = server();
  const model = await authorized.handler(request({ ...body, requestId: "request-model-123456", modelId: "unknown" }, "request-model-123456"));
  assert.equal((await model.json()).error.code, "MODEL_NOT_IN_CATALOG");
});

test("idempotently returns the same result and refuses request-id payload substitution", async () => {
  const { handler, calls } = server();
  const first = await handler(request());
  const second = await handler(request());
  assert.deepEqual(await first.json(), await second.json());
  assert.equal(calls.length, 1);
  const substituted = await handler(request({ ...body, input: { prompt: "different" } }));
  assert.equal(substituted.status, 409);
});

test("does not execute an unconfigured capability handler", async () => {
  const { handler } = server({ capabilityHandlers: {} });
  const response = await handler(request());
  assert.equal((await response.json()).error.code, "CAPABILITY_UNAVAILABLE");
});

test("supports a gateway hosted below an origin base path", async () => {
  const { handler } = server({ identity: { ...identity, basePath: "/base" } });
  const metadata = await handler(new Request("https://gateway.example.test/.well-known/paillasse-gateway"));
  assert.equal((await metadata.json()).basePath, "/base");
  const proof = await handler(new Request("https://gateway.example.test/base/v1/identity/proof", {
    method: "POST", body: JSON.stringify({
      protocolVersion: 1, nonce: "nonce-123456789012345", endpoint: "https://gateway.example.test/base",
      gatewayId: identity.gatewayId
    })
  }));
  assert.equal(proof.status, 200);
});

test("scopes idempotency keys to the authenticated participant", async () => {
  let calls = 0;
  const { handler } = server({
    authenticateRequest: async request => ({
      authenticated: true,
      identityId: request.headers.get("x-actor"),
      grants: [{ capabilityId: "llm-inference", grantId: "grant-" + request.headers.get("x-actor") }]
    }),
    capabilityHandlers: {
      "llm-inference": { invoke: async ({ principal }) => ({ actor: principal.identityId, call: ++calls }) }
    }
  });
  const forActor = actor => new Request("https://gateway.example.test/v1/capabilities/llm-inference/invoke", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "Idempotency-Key": body.requestId,
      "x-actor": actor
    },
    body: JSON.stringify(body)
  });
  const first = await (await handler(forActor("participant:a"))).json();
  const second = await (await handler(forActor("participant:b"))).json();
  assert.equal(first.result.actor, "participant:a");
  assert.equal(second.result.actor, "participant:b");
  assert.equal(calls, 2);
});

test("serves a fresh challenge-bound signed manifest only to an authenticated session", async () => {
  const { handler } = server();
  const response = await handler(new Request("https://gateway.example.test/v1/manifest", {
    headers: {
      "Authorization": "Bearer session-token",
      "X-Paillasse-Challenge": "fresh-manifest-nonce-123456"
    }
  }));
  assert.equal(response.status, 200);
  const envelope = await response.json();
  assert.equal(envelope.manifest.manifestRevision, "v9");
  assert.equal(envelope.proof.challenge.purpose, "gateway-manifest");
  assert.equal(envelope.proof.challenge.nonce, "fresh-manifest-nonce-123456");
  assert.equal(typeof envelope.proof.challenge.manifestDigest, "string");
});

test("rejects a manifest request without a fresh challenge", async () => {
  const { handler } = server();
  const response = await handler(new Request("https://gateway.example.test/v1/manifest"));
  assert.equal(response.status, 400);
});

test("passes the exact invocation context to the authorization adapter", async () => {
  let authorizedContext;
  const { handler } = server({
    authenticateRequest: async (_request, context) => {
      authorizedContext = context;
      return {
        authenticated: true, identityId: "participant:scoped",
        grants: [{ capabilityId: "llm-inference", grantId: "grant-scoped", active: true }]
      };
    }
  });
  const result = await handler(request());
  assert.equal(result.status, 200);
  assert.equal(authorizedContext.capabilityId, "llm-inference");
  assert.equal(authorizedContext.operation, "generate");
  assert.equal(authorizedContext.modelId, "model-a");
  assert.deepEqual(authorizedContext.input, { prompt: "hello" });
});

test("rejects oversized streamed invocation bodies before JSON parsing", async () => {
  const { handler } = server({ maxBodyBytes: 1024 });
  const oversized = request({ ...body, input: { blob: "x".repeat(2048) } });
  const response = await handler(oversized);
  assert.equal(response.status, 413);
  assert.match((await response.json()).error.message, /trop volumineuse/);
});
