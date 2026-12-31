import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import {
  discoverGateway, trustGateway, beginGatewayConnection, markGatewayConnected,
  authenticateGateway, publishGatewayManifest, grantGatewayCapability, setGatewayRoute
} from "../src/gateways/registry.js";
import { createCapabilityRouter } from "../src/gateways/router.js";

async function withDatabase(run) {
  const name = "capability-router-" + crypto.randomUUID();
  const productId = "org.ric.capability-router-test";
  const db = await openPaillasseDatabase({ name });
  try { await run(db, productId); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

async function configureGateway(db, productId) {
  const machineId = "machine:" + "c".repeat(64);
  const gateway = await discoverGateway(db, productId, {
    machineId, localId: "router", name: "Router gateway", endpoint: "https://router.example.test"
  });
  await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
  await beginGatewayConnection(db, productId, gateway.gatewayId);
  await markGatewayConnected(db, productId, gateway.gatewayId);
  await authenticateGateway(db, productId, gateway.gatewayId, { authenticate: async () => true });
  await publishGatewayManifest(db, productId, gateway.gatewayId, {
    manifestRevision: "7",
    capabilities: [{ id: "proof-assistant", contractVersion: "1.0.0", operations: ["prove"] }]
  }, { verifyManifest: async () => true });
  await grantGatewayCapability(db, productId, gateway.gatewayId, "proof-assistant", { grantId: "grant-proof" });
  return gateway;
}

test("dispatches direct capabilities only through their configured direct adapter", async () => {
  await withDatabase(async (db, productId) => {
    const calls = [];
    const router = createCapabilityRouter({
      db, productId,
      directAdapters: { scoring: { invoke: async request => { calls.push(request); return { score: 0.9 }; } } }
    });
    const result = await router.invoke("scoring", {
      operation: "score", input: { text: "sample" }, requestId: "req-direct-0001"
    });
    assert.equal(result.score, 0.9);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].operation, "score");
  });
});

test("dispatches gateway capabilities to the selected gateway and exact model", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await configureGateway(db, productId);
    await setGatewayRoute(db, productId, "proof-assistant", { mode: "gateway", gatewayId: gateway.gatewayId });
    let request;
    const router = createCapabilityRouter({
      db, productId, getSessionToken: async () => "session-token",
      fetchImpl: async (url, options) => {
        request = { url, options };
        return {
          ok: true, status: 200, headers: { get: () => null },
          text: async () => JSON.stringify({
            protocolVersion: 1, requestId: "req-proof-0001", status: "succeeded", result: { valid: true }
          })
        };
      }
    });
    const result = await router.invoke("proof-assistant", {
      operation: "prove", input: { proposition: "P" }, requestId: "req-proof-0001"
    });
    assert.equal(result.result.valid, true);
    assert.equal(request.url, "https://router.example.test/v1/capabilities/proof-assistant/invoke");
    assert.equal(request.options.headers["Idempotency-Key"], "req-proof-0001");
  });
});

test("never falls back from an unavailable selected gateway to a direct provider", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await configureGateway(db, productId);
    await setGatewayRoute(db, productId, "proof-assistant", { mode: "gateway", gatewayId: gateway.gatewayId });
    let directCalled = false;
    const router = createCapabilityRouter({
      db, productId,
      directAdapters: { "proof-assistant": { invoke: async () => { directCalled = true; return {}; } } },
      getSessionToken: async () => "token",
      fetchImpl: async () => { throw new Error("network unavailable"); }
    });
    await assert.rejects(router.invoke("proof-assistant", {
      operation: "prove", input: {}, requestId: "req-proof-0002"
    }), /network unavailable/);
    assert.equal(directCalled, false);
  });
});
