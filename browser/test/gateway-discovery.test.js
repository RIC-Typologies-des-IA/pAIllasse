import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import { createLocalParticipantIdentity } from "../src/collaboration/identity-vault.js";
import {
  acceptMachineLinkCertificate, approveMachineLinkRequest, createMachineIdentityProof,
  createMachineLinkRequest, ensureMachineIdentity
} from "../src/collaboration/machine-identity.js";
import { discoverGatewayEndpoint, verifyGatewayIdentityProof } from "../src/gateways/discovery.js";
import {
  trustGateway, beginGatewayConnection, markGatewayConnected, authenticateGateway
} from "../src/gateways/registry.js";
import { readGatewayManifest } from "../src/gateways/client.js";
import { createGatewayRequestHandler } from "../src/gateways/server.js";

async function withDatabase(run) {
  const name = "gateway-discovery-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try { await run(db); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

function jsonResponse(value) {
  const text = JSON.stringify(value);
  return { ok: true, status: 200, headers: { get: () => String(new TextEncoder().encode(text).length) }, text: async () => text };
}

test("discovers and cryptographically verifies a gateway endpoint using a fresh challenge", async () => {
  await withDatabase(async db => {
    const identity = await createLocalParticipantIdentity(db, "product");
    const machine = await ensureMachineIdentity(db, "product");
    const request = await createMachineLinkRequest(db, "product", machine);
    const certificate = await approveMachineLinkRequest(identity, request);
    const linked = await acceptMachineLinkCertificate(db, "product", machine, certificate);
    let nonce;
    const endpoint = "https://gateway.example.test/base";
    const gatewayId = "gateway:" + machine.machineId + ":edge";
    const fetchImpl = async (url, options) => {
      if (url.endsWith("/.well-known/paillasse-gateway")) {
        return jsonResponse({
          protocol: "paillasse-gateway", protocolVersion: 1,
          gatewayId, machineId: machine.machineId, localId: "edge",
          name: "Edge gateway", ownerIdentityId: identity.identityId
        });
      }
      const body = JSON.parse(options.body);
      nonce = body.nonce;
      const proof = await createMachineIdentityProof(machine, linked, {
        purpose: "gateway-endpoint-proof", endpoint, gatewayId,
        nonce, issuedAt: Date.now(), expiresAt: Date.now() + 60_000
      });
      return jsonResponse({ proof });
    };
    const discovered = await discoverGatewayEndpoint(db, "product", endpoint, { fetchImpl });
    assert.equal(discovered.gatewayId, gatewayId);
    assert.equal(await verifyGatewayIdentityProof(discovered), true);
    const trusted = await trustGateway(db, "product", gatewayId, {
      verifyIdentityProof: gateway => verifyGatewayIdentityProof(gateway)
    });
    assert.equal(trusted.trustStatus, "trusted");
    assert.ok(nonce);
  });
});

test("rejects a proof that does not answer the fresh endpoint challenge", async () => {
  await withDatabase(async db => {
    const identity = await createLocalParticipantIdentity(db, "product");
    const machine = await ensureMachineIdentity(db, "product");
    const request = await createMachineLinkRequest(db, "product", machine);
    const certificate = await approveMachineLinkRequest(identity, request);
    const linked = await acceptMachineLinkCertificate(db, "product", machine, certificate);
    const gatewayId = "gateway:" + machine.machineId + ":edge";
    const endpoint = "https://gateway.example.test";
    const fetchImpl = async url => {
      if (url.includes(".well-known")) return jsonResponse({
        protocol: "paillasse-gateway", protocolVersion: 1, gatewayId,
        machineId: machine.machineId, localId: "edge", ownerIdentityId: identity.identityId
      });
      const proof = await createMachineIdentityProof(machine, linked, {
        purpose: "gateway-endpoint-proof", endpoint, gatewayId,
        nonce: "stale-nonce-do-not-match", issuedAt: Date.now(), expiresAt: Date.now() + 60_000
      });
      return jsonResponse({ proof });
    };
    await assert.rejects(discoverGatewayEndpoint(db, "product", endpoint, { fetchImpl }), /défi/);
  });
});

test("verifies and accepts a signed remote capability manifest end to end", async () => {
  await withDatabase(async db => {
    const identity = await createLocalParticipantIdentity(db, "product");
    const machine = await ensureMachineIdentity(db, "product");
    const request = await createMachineLinkRequest(db, "product", machine);
    const certificate = await approveMachineLinkRequest(identity, request);
    const linked = await acceptMachineLinkCertificate(db, "product", machine, certificate);
    const gatewayId = "gateway:" + machine.machineId + ":edge";
    const endpoint = "https://gateway.example.test";
    const discovered = await discoverGatewayEndpoint(db, "product", endpoint, {
      fetchImpl: async (url, options) => {
        if (url.includes(".well-known")) return jsonResponse({
          protocol: "paillasse-gateway", protocolVersion: 1, gatewayId,
          machineId: machine.machineId, localId: "edge", ownerIdentityId: identity.identityId
        });
        const challenge = JSON.parse(options.body);
        return jsonResponse({ proof: await createMachineIdentityProof(machine, linked, {
          purpose: "gateway-endpoint-proof", endpoint, gatewayId,
          nonce: challenge.nonce, issuedAt: Date.now(), expiresAt: Date.now() + 60_000
        }) });
      }
    });
    await trustGateway(db, "product", discovered.gatewayId, {
      verifyIdentityProof: gateway => verifyGatewayIdentityProof(gateway)
    });
    await beginGatewayConnection(db, "product", gatewayId);
    await markGatewayConnected(db, "product", gatewayId);
    await authenticateGateway(db, "product", gatewayId, { authenticate: async () => true });

    const server = createGatewayRequestHandler({
      identity: { machineId: machine.machineId, localId: "edge", gatewayId,
        ownerIdentityId: identity.identityId, name: "Signed gateway" },
      getManifest: async () => ({
        manifestRevision: "revision-9",
        capabilities: [{ id: "llm-inference", contractVersion: "1.0.0",
          operations: ["generate"], models: [{ id: "model-a" }] }]
      }),
      createIdentityProof: payload => createMachineIdentityProof(machine, linked, payload),
      authenticateRequest: async () => ({
        authenticated: true, identityId: identity.identityId,
        grants: [{ capabilityId: "llm-inference", grantId: "grant-llm" }]
      }),
      capabilityHandlers: { "llm-inference": { invoke: async () => ({}) } }
    });
    const snapshot = await readGatewayManifest({
      mode: "gateway", gatewayId, machineId: machine.machineId,
      ownerIdentityId: identity.identityId, endpoints: [endpoint]
    }, {
      getSessionToken: async () => "ephemeral-token",
      fetchImpl: (url, options) => server(new Request(url, options))
    });
    assert.equal(snapshot.verified, true);
    assert.equal(snapshot.manifest.manifestRevision, "revision-9");
    assert.equal(snapshot.manifest.capabilities[0].models[0].id, "model-a");
  });
});

test("rejects oversized streamed discovery metadata before JSON parsing", async () => {
  await withDatabase(async db => {
    await assert.rejects(discoverGatewayEndpoint(db, "product", "https://gateway.example.test", {
      fetchImpl: async () => new Response("x".repeat(40_000), { status: 200 })
    }), /trop volumineux/);
  });
});
