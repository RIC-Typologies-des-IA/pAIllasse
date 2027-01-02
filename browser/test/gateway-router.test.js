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

test("routes scoring and peer discovery independently through two different gateways", async () => {
  await withDatabase(async (db, productId) => {
    const machineA = "machine:" + "d".repeat(64);
    const machineB = "machine:" + "e".repeat(64);
    async function activate({ machineId, localId, endpoint, capability }) {
      const gateway = await discoverGateway(db, productId, {
        machineId, localId, name: localId, endpoint
      });
      await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
      await beginGatewayConnection(db, productId, gateway.gatewayId);
      await markGatewayConnected(db, productId, gateway.gatewayId);
      await authenticateGateway(db, productId, gateway.gatewayId, { authenticate: async () => true });
      await publishGatewayManifest(db, productId, gateway.gatewayId, {
        manifestRevision: "rev-" + localId,
        capabilities: [capability]
      }, { verifyManifest: async () => true });
      await grantGatewayCapability(db, productId, gateway.gatewayId, capability.id, {
        grantId: "grant-" + localId
      });
      await setGatewayRoute(db, productId, capability.id, {
        mode: "gateway", gatewayId: gateway.gatewayId
      });
      return gateway;
    }
    const scoring = await activate({
      machineId: machineA, localId: "scoring", endpoint: "https://scoring.example.test",
      capability: {
        id: "scoring", contractVersion: "1.0.0", operations: ["score"],
        models: [{ id: "scorer-v2" }]
      }
    });
    const discovery = await activate({
      machineId: machineB, localId: "discovery", endpoint: "https://discovery.example.test",
      capability: {
        id: "peer-discovery", contractVersion: "1.0.0", operations: ["get-relays"]
      }
    });
    const seen = [];
    const tokens = new Map([
      [scoring.gatewayId, "scoring-session"],
      [discovery.gatewayId, "discovery-session"]
    ]);
    const router = createCapabilityRouter({
      db, productId,
      getSessionToken: gatewayId => tokens.get(gatewayId),
      onTrace: event => seen.push(event),
      fetchImpl: async (url, options) => {
        const gatewayId = url.startsWith("https://scoring.example.test")
          ? scoring.gatewayId : discovery.gatewayId;
        assert.equal(options.headers.Authorization, "Bearer " + tokens.get(gatewayId));
        const body = JSON.parse(options.body);
        return {
          ok: true, status: 200, headers: { get: () => null },
          text: async () => JSON.stringify({
            protocolVersion: 1, requestId: body.requestId, status: "succeeded",
            result: gatewayId === scoring.gatewayId
              ? { scores: { quality: 0.9 } }
              : { protocol: "nostr", relays: ["wss://relay.example"], expiresAt: Date.now() + 60_000 }
          })
        };
      }
    });
    const scoreResult = await router.invoke("scoring", {
      operation: "score", modelId: "scorer-v2",
      input: { text: "sample" }, requestId: "req-scoring-0001"
    });
    const discoveryResult = await router.invoke("peer-discovery", {
      operation: "get-relays", input: {}, requestId: "req-discovery-0001"
    });
    assert.deepEqual(scoreResult.result.scores, { quality: 0.9 });
    assert.equal(discoveryResult.result.protocol, "nostr");
    assert.equal(seen.find(item => item.capabilityId === "scoring" && item.type === "capability.dispatch.started").gatewayId, scoring.gatewayId);
    assert.equal(seen.find(item => item.capabilityId === "peer-discovery" && item.type === "capability.dispatch.started").gatewayId, discovery.gatewayId);
    assert.notEqual(scoring.machineId, discovery.machineId);
  });
});


test("reads can be pinned to a historical gateway without changing the configured route", async () => {
  await withDatabase(async (db, productId) => {
    const historical = await configureGateway(db, productId);
    const current = await discoverGateway(db, productId, {
      machineId: "machine:" + "f".repeat(64), localId: "current",
      name: "Current storage", endpoint: "https://current.example.test"
    });
    await trustGateway(db, productId, current.gatewayId, { verifyIdentityProof: async () => true });
    await beginGatewayConnection(db, productId, current.gatewayId);
    await markGatewayConnected(db, productId, current.gatewayId);
    await authenticateGateway(db, productId, current.gatewayId, { authenticate: async () => true });
    await publishGatewayManifest(db, productId, current.gatewayId, {
      manifestRevision: "8",
      capabilities: [{ id: "proof-assistant", contractVersion: "1.0.0", operations: ["prove"] }]
    }, { verifyManifest: async () => true });
    await grantGatewayCapability(db, productId, current.gatewayId, "proof-assistant", { grantId: "grant-current" });
    await setGatewayRoute(db, productId, "proof-assistant", { mode: "gateway", gatewayId: current.gatewayId });

    const urls = [];
    const router = createCapabilityRouter({
      db, productId, getSessionToken: async gatewayId => "token-" + gatewayId,
      fetchImpl: async (url, options) => {
        urls.push({ url, authorization: options.headers.Authorization });
        return {
          ok: true, status: 200, headers: { get: () => null },
          text: async () => JSON.stringify({
            protocolVersion: 1, requestId: "req-historical-0001",
            status: "succeeded", result: { valid: true }
          })
        };
      }
    });
    await router.invoke("proof-assistant", {
      operation: "prove", input: {}, requestId: "req-historical-0001",
      gatewayId: historical.gatewayId
    });
    assert.equal(urls[0].url, "https://router.example.test/v1/capabilities/proof-assistant/invoke");
    assert.equal(urls[0].authorization, "Bearer token-" + historical.gatewayId);
    assert.equal((await (await import("../src/gateways/registry.js")).resolveGatewayRoute(
      db, productId, "proof-assistant"
    )).gatewayId, current.gatewayId);
  });
});
