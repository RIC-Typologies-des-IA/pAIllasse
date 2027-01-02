import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase, getSetting } from "../src/storage/indexeddb.js";
import {
  discoverGateway, trustGateway, beginGatewayConnection, markGatewayConnected,
  authenticateGateway, publishGatewayManifest, grantGatewayCapability,
  revokeGatewayCapability, revokeGateway, disconnectGateway, setGatewayRoute,
  resolveGatewayRoute, getGatewayRouteSelection, listGateways, GATEWAY_REGISTRY_KEY
} from "../src/gateways/registry.js";
import { GATEWAY_ROUTES_KEY } from "../src/gateways/registry.js";
import { normalizeInferenceRouting } from "../src/inference/routing.js";

async function withDatabase(run) {
  const name = "gateway-registry-" + crypto.randomUUID();
  const productId = "org.ric.gateway-test";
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

const machineA = "machine:" + "a".repeat(64);
const machineB = "machine:" + "b".repeat(64);
const descriptor = (localId, machineId = machineA, endpoint = "https://gateway.example.test/api") => ({
  localId, machineId, name: "Gateway " + localId, endpoint, ownerIdentityId: "participant:owner-a"
});
const manifest = {
  manifestRevision: "42",
  capabilities: [
    { id: "llm-inference", contractVersion: "1.0.0", operations: ["generate"], models: [{ id: "model-a" }] },
    { id: "scoring", contractVersion: "1.0.0", operations: ["score"] },
    { id: "turn-relay", contractVersion: "1.0.0", operations: ["allocate", "refresh"] }
  ]
};

async function activate(db, productId, gatewayId) {
  await trustGateway(db, productId, gatewayId, { verifyIdentityProof: async () => true });
  await beginGatewayConnection(db, productId, gatewayId);
  await markGatewayConnected(db, productId, gatewayId);
  await authenticateGateway(db, productId, gatewayId, { authenticate: async () => true });
  await publishGatewayManifest(db, productId, gatewayId, manifest, { verifyManifest: async () => true });
  for (const capabilityId of ["llm-inference", "scoring", "turn-relay"]) {
    await grantGatewayCapability(db, productId, gatewayId, capabilityId, { grantId: "grant:" + capabilityId });
  }
}

test("discovers an untrusted gateway and requires machine-proof verification before trust", async () => {
  await withDatabase(async (db, productId) => {
    const discovered = await discoverGateway(db, productId, descriptor("alpha"));
    assert.equal(discovered.trustStatus, "discovered");
    assert.equal(discovered.connectionStatus, "disconnected");
    await assert.rejects(trustGateway(db, productId, discovered.gatewayId, {
      verifyIdentityProof: async () => false
    }), /preuve cryptographique/);
    const trusted = await trustGateway(db, productId, discovered.gatewayId, {
      verifyIdentityProof: async ({ machineId }) => machineId === machineA
    });
    assert.equal(trusted.trustStatus, "trusted");
  });
});

test("supports N gateways, each with a separate machine-scoped identity", async () => {
  await withDatabase(async (db, productId) => {
    const first = await discoverGateway(db, productId, descriptor("alpha"));
    const second = await discoverGateway(db, productId, descriptor("beta", machineB, "https://other.example.test/gw"));
    assert.notEqual(first.gatewayId, second.gatewayId);
    assert.equal(first.machineId, machineA);
    assert.equal(second.machineId, machineB);
    assert.equal((await listGateways(db, productId)).length, 2);
    const saved = await getSetting(db, productId, GATEWAY_REGISTRY_KEY);
    assert.equal(saved.length, 2);
  });
});

test("requires authenticated connection, fresh manifest and explicit per-capability grant for routing", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await setGatewayRoute(db, productId, "llm-inference", { mode: "gateway", gatewayId: gateway.gatewayId });
    await assert.rejects(resolveGatewayRoute(db, productId, "llm-inference"), /confiance, connexion/);
    await activate(db, productId, gateway.gatewayId);
    const route = await resolveGatewayRoute(db, productId, "llm-inference");
    assert.equal(route.ready, true);
    assert.equal(route.gatewayId, gateway.gatewayId);
    assert.deepEqual(route.models.map(item => item.id), ["model-a"]);
    await setGatewayRoute(db, productId, "document-storage", { mode: "gateway", gatewayId: gateway.gatewayId });
    await assert.rejects(resolveGatewayRoute(db, productId, "document-storage"), /autorisation manquante/);
  });
});


test("pins the selected model to the routed gateway catalog and rejects stale selections", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("model-pin"));
    await activate(db, productId, gateway.gatewayId);
    await setGatewayRoute(db, productId, "llm-inference", {
      mode: "gateway", gatewayId: gateway.gatewayId, selectedModelId: "model-a"
    });
    const selection = await getGatewayRouteSelection(db, productId, "llm-inference");
    assert.equal(selection.selectedModelId, "model-a");
    const route = await resolveGatewayRoute(db, productId, "llm-inference");
    assert.equal(route.selectedModelId, "model-a");
    await publishGatewayManifest(db, productId, gateway.gatewayId, {
      manifestRevision: "43",
      capabilities: [
        { id: "llm-inference", contractVersion: "1.0.0", operations: ["generate"], models: [{ id: "model-b" }] },
        { id: "scoring", contractVersion: "1.0.0", operations: ["score"] },
        { id: "turn-relay", contractVersion: "1.0.0", operations: ["allocate", "refresh"] }
      ]
    }, { verifyManifest: async () => true });
    await assert.rejects(resolveGatewayRoute(db, productId, "llm-inference"), /modèle/);
  });
});

test("keeps capability grants independent and preserves other capabilities on revocation", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await activate(db, productId, gateway.gatewayId);
    await setGatewayRoute(db, productId, "scoring", { mode: "gateway", gatewayId: gateway.gatewayId });
    await setGatewayRoute(db, productId, "turn-relay", { mode: "gateway", gatewayId: gateway.gatewayId });
    await revokeGatewayCapability(db, productId, gateway.gatewayId, "scoring");
    await assert.rejects(resolveGatewayRoute(db, productId, "scoring"), /autorisation manquante/);
    assert.equal((await resolveGatewayRoute(db, productId, "turn-relay")).ready, true);
  });
});

test("disconnect invalidates session/catalogue; reconnect requires a new authentication and manifest", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await setGatewayRoute(db, productId, "llm-inference", { mode: "gateway", gatewayId: gateway.gatewayId });
    await activate(db, productId, gateway.gatewayId);
    await disconnectGateway(db, productId, gateway.gatewayId);
    await assert.rejects(resolveGatewayRoute(db, productId, "llm-inference"), /confiance, connexion/);
    const disconnected = (await listGateways(db, productId))[0];
    assert.equal(disconnected.trustStatus, "trusted");
    assert.equal(disconnected.connectionStatus, "disconnected");
    assert.equal(disconnected.manifest, null);
    await beginGatewayConnection(db, productId, gateway.gatewayId);
    await markGatewayConnected(db, productId, gateway.gatewayId);
    await authenticateGateway(db, productId, gateway.gatewayId, { authenticate: async () => true });
    await publishGatewayManifest(db, productId, gateway.gatewayId, manifest, { verifyManifest: async () => true });
    await grantGatewayCapability(db, productId, gateway.gatewayId, "llm-inference", { grantId: "grant:llm" });
    assert.equal((await resolveGatewayRoute(db, productId, "llm-inference")).ready, true);
  });
});

test("global revocation blocks new use and cannot be undone by rediscovery", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await activate(db, productId, gateway.gatewayId);
    await revokeGateway(db, productId, gateway.gatewayId);
    await assert.rejects(discoverGateway(db, productId, descriptor("alpha")), /révoquée/);
    await assert.rejects(beginGatewayConnection(db, productId, gateway.gatewayId), /confiance/);
    const revoked = (await listGateways(db, productId))[0];
    assert.equal(revoked.trustStatus, "revoked");
    assert.deepEqual(revoked.grants, []);
  });
});

test("accepts independent direct routes and stores routes without limiting gateway count", async () => {
  await withDatabase(async (db, productId) => {
    const gateways = [];
    for (let index = 0; index < 5; index++) {
      gateways.push(await discoverGateway(db, productId, descriptor("gateway-" + index, machineA,
        "https://gateway-" + index + ".example.test/api")));
    }
    await setGatewayRoute(db, productId, "scoring", { mode: "direct", providerId: "local-scorer" });
    await setGatewayRoute(db, productId, "peer-discovery", { mode: "gateway", gatewayId: gateways[4].gatewayId });
    const routes = await getSetting(db, productId, GATEWAY_ROUTES_KEY);
    assert.equal(routes.scoring.mode, "direct");
    assert.equal(routes["peer-discovery"].gatewayId, gateways[4].gatewayId);
    assert.equal((await listGateways(db, productId)).length, 5);
  });
});

test("does not accept an untrusted endpoint or a capability with duplicate model ids", async () => {
  await withDatabase(async (db, productId) => {
    await assert.rejects(discoverGateway(db, productId, descriptor("bad", machineA, "http://remote.example.test/api")), /HTTPS/);
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
    await beginGatewayConnection(db, productId, gateway.gatewayId);
    await markGatewayConnected(db, productId, gateway.gatewayId);
    await authenticateGateway(db, productId, gateway.gatewayId, { authenticate: async () => true });
    await assert.rejects(publishGatewayManifest(db, productId, gateway.gatewayId, {
      capabilities: [{ id: "llm-inference", models: [{ id: "same" }, { id: "same" }] }]
    }, { verifyManifest: async () => true }), /Catalogue de modèles/);
  });
});

test("does not silently trust a new endpoint added to an already trusted gateway identity", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
    await assert.rejects(discoverGateway(db, productId, descriptor("alpha", machineA,
      "https://new-endpoint.example.test/api")), /nouvel endpoint.*vérifié/);
  });
});

test("legacy inference routing accepts more than three gateways and rejects duplicate identifiers", () => {
  const gateways = Array.from({ length: 5 }, (_, index) => ({
    id: "gw-" + index, name: "Gateway " + index,
    baseUrl: "https://gw-" + index + ".example.test/api", capabilities: ["llm"]
  }));
  assert.equal(normalizeInferenceRouting({ gateways }).gateways.length, 5);
  assert.throws(() => normalizeInferenceRouting({ gateways: [gateways[0], gateways[0]] }), /dupliqué/);
});

test("does not allow a discovery announcement to replace the owner of a trusted gateway", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
    await assert.rejects(discoverGateway(db, productId, {
      ...descriptor("alpha"), ownerIdentityId: "participant:attacker"
    }), /propriétaire.*simple annonce/);
  });
});

test("rejects a manifest timestamp implausibly in the future", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"), { now: 1_000 });
    await setGatewayRoute(db, productId, "llm-inference", { mode: "gateway", gatewayId: gateway.gatewayId });
    await activate(db, productId, gateway.gatewayId);
    await assert.rejects(resolveGatewayRoute(db, productId, "llm-inference", {
      now: 1_000, maxManifestAgeMs: 300_000
    }), /confiance, connexion/);
  });
});

test("routes different capabilities independently across multiple trusted gateways", async () => {
  await withDatabase(async (db, productId) => {
    const first = await discoverGateway(db, productId, descriptor("alpha", machineA,
      "https://alpha.example.test/api"));
    const second = await discoverGateway(db, productId, descriptor("beta", machineB,
      "https://beta.example.test/api"));
    await activate(db, productId, first.gatewayId);
    await activate(db, productId, second.gatewayId);
    await setGatewayRoute(db, productId, "llm-inference", { mode: "gateway", gatewayId: first.gatewayId });
    await setGatewayRoute(db, productId, "scoring", { mode: "gateway", gatewayId: second.gatewayId });
    await setGatewayRoute(db, productId, "turn-relay", { mode: "gateway", gatewayId: first.gatewayId });
    assert.equal((await resolveGatewayRoute(db, productId, "llm-inference")).gatewayId, first.gatewayId);
    assert.equal((await resolveGatewayRoute(db, productId, "scoring")).gatewayId, second.gatewayId);
    assert.equal((await resolveGatewayRoute(db, productId, "turn-relay")).gatewayId, first.gatewayId);
  });
});

test("discovery announcements cannot refresh an authenticated manifest", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("alpha"));
    await activate(db, productId, gateway.gatewayId);
    await setGatewayRoute(db, productId, "llm-inference", { mode: "gateway", gatewayId: gateway.gatewayId });
    const future = Date.now() + 10 * 60 * 1000;
    await discoverGateway(db, productId, descriptor("alpha"), { now: future });
    await assert.rejects(resolveGatewayRoute(db, productId, "llm-inference", {
      now: future, maxManifestAgeMs: 5 * 60 * 1000
    }), /confiance, connexion/);
  });
});

test("allows a transport disconnect to cancel a pending gateway connection", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("pending"));
    await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
    await beginGatewayConnection(db, productId, gateway.gatewayId);
    const disconnected = await disconnectGateway(db, productId, gateway.gatewayId);
    assert.equal(disconnected.connectionStatus, "disconnected");
    await assert.rejects(markGatewayConnected(db, productId, gateway.gatewayId), /Transition vers connected interdite/);
  });
});

test("preserves concurrent independent capability route updates", async () => {
  await withDatabase(async (db, productId) => {
    await Promise.all([
      setGatewayRoute(db, productId, "llm-inference", { mode: "direct", providerId: "provider-a" }),
      setGatewayRoute(db, productId, "scoring", { mode: "direct", providerId: "provider-b" }),
      setGatewayRoute(db, productId, "turn-relay", { mode: "direct", providerId: "provider-c" })
    ]);
    const routes = await getSetting(db, productId, GATEWAY_ROUTES_KEY);
    assert.equal(routes["llm-inference"].providerId, "provider-a");
    assert.equal(routes.scoring.providerId, "provider-b");
    assert.equal(routes["turn-relay"].providerId, "provider-c");
  });
});

test("does not reactivate an old capability grant after a contract version change", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("contract"));
    await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
    await activate(db, productId, gateway.gatewayId);
    await publishGatewayManifest(db, productId, gateway.gatewayId, {
      manifestRevision: "1",
      capabilities: [{ id: "llm-inference", contractVersion: "1.0.0" }]
    }, { verifyManifest: async () => true });
    await grantGatewayCapability(db, productId, gateway.gatewayId, "llm-inference", { grantId: "grant-v1" });
    await setGatewayRoute(db, productId, "llm-inference", { mode: "gateway", gatewayId: gateway.gatewayId });
    await publishGatewayManifest(db, productId, gateway.gatewayId, {
      manifestRevision: "2",
      capabilities: [{ id: "llm-inference", contractVersion: "2.0.0" }]
    }, { verifyManifest: async () => true });
    await assert.rejects(resolveGatewayRoute(db, productId, "llm-inference"), /confiance, connexion, catalogue ou autorisation/);
    const updated = (await listGateways(db, productId)).find(item => item.gatewayId === gateway.gatewayId);
    assert.equal(updated.grants.length, 0);
  });
});

test("does not revive a grant when a removed capability is later re-advertised", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("removed"));
    await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
    await activate(db, productId, gateway.gatewayId);
    await publishGatewayManifest(db, productId, gateway.gatewayId, {
      manifestRevision: "1",
      capabilities: [{ id: "scoring", contractVersion: "1.0.0" }]
    }, { verifyManifest: async () => true });
    await grantGatewayCapability(db, productId, gateway.gatewayId, "scoring", { grantId: "grant-score" });
    await publishGatewayManifest(db, productId, gateway.gatewayId, {
      manifestRevision: "2", capabilities: [{ id: "llm-inference", contractVersion: "1.0.0" }]
    }, { verifyManifest: async () => true });
    await publishGatewayManifest(db, productId, gateway.gatewayId, {
      manifestRevision: "3",
      capabilities: [
        { id: "llm-inference", contractVersion: "1.0.0" },
        { id: "scoring", contractVersion: "1.0.0" }
      ]
    }, { verifyManifest: async () => true });
    const updated = (await listGateways(db, productId)).find(item => item.gatewayId === gateway.gatewayId);
    assert.equal(updated.grants.some(grant => grant.capabilityId === "scoring"), false);
  });
});

test("requires a fresh authenticated manifest before granting a capability", async () => {
  await withDatabase(async (db, productId) => {
    const gateway = await discoverGateway(db, productId, descriptor("stale-grant"));
    await activate(db, productId, gateway.gatewayId);
    await revokeGatewayCapability(db, productId, gateway.gatewayId, "scoring");
    await assert.rejects(grantGatewayCapability(db, productId, gateway.gatewayId, "scoring", {
      grantId: "grant-stale", now: Date.now() + 10 * 60 * 1000
    }), /manifeste frais requis/);
  });
});


test("resolves historical storage reads against the exact recorded gateway, independent of the current route", async () => {
  await withDatabase(async (db, productId) => {
    async function activateStorage(localId, machineId, endpoint) {
      const gateway = await discoverGateway(db, productId, descriptor(localId, machineId, endpoint));
      await trustGateway(db, productId, gateway.gatewayId, { verifyIdentityProof: async () => true });
      await beginGatewayConnection(db, productId, gateway.gatewayId);
      await markGatewayConnected(db, productId, gateway.gatewayId);
      await authenticateGateway(db, productId, gateway.gatewayId, { authenticate: async () => true });
      await publishGatewayManifest(db, productId, gateway.gatewayId, {
        manifestRevision: "storage-" + localId,
        capabilities: [{ id: "document-storage", contractVersion: "1.0.0", operations: ["store-object", "read-object"] }]
      }, { verifyManifest: async () => true });
      await grantGatewayCapability(db, productId, gateway.gatewayId, "document-storage", {
        grantId: "grant-storage-" + localId
      });
      return gateway;
    }
    const original = await activateStorage("original-storage", machineA, "https://storage-a.example.test");
    const current = await activateStorage("current-storage", machineB, "https://storage-b.example.test");
    await setGatewayRoute(db, productId, "document-storage", {
      mode: "gateway", gatewayId: current.gatewayId
    });
    const normalRoute = await resolveGatewayRoute(db, productId, "document-storage");
    assert.equal(normalRoute.gatewayId, current.gatewayId);
    const historicalRoute = await resolveGatewayRoute(db, productId, "document-storage", {
      gatewayId: original.gatewayId
    });
    assert.equal(historicalRoute.gatewayId, original.gatewayId);
    assert.equal(historicalRoute.machineId, machineA);
    await revokeGatewayCapability(db, productId, original.gatewayId, "document-storage");
    await assert.rejects(resolveGatewayRoute(db, productId, "document-storage", {
      gatewayId: original.gatewayId
    }), /autorisation manquante/);
    assert.equal((await resolveGatewayRoute(db, productId, "document-storage")).gatewayId, current.gatewayId);
  });
});
