import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import { createLocalParticipantIdentity, participantIdentityId, renameParticipantIdentity } from "../src/collaboration/identity-vault.js";
import { normalizeInferenceRouting, resolveInferenceRoute } from "../src/inference/routing.js";
import {
  acceptMachineLinkCertificate, approveMachineLinkRequest, createMachineIdentityProof, decodeMachineLinkPayload, encodeMachineLinkPayload,
  createMachineLinkRequest, ensureMachineIdentity, inferenceEngineId, loadLinkedParticipantIdentity,
  machineIdForPublicKey, machineResourceId, renameMachine, verifyMachineIdentityProof
} from "../src/collaboration/machine-identity.js";

async function withDatabase(run) {
  const name = "machine-identity-" + crypto.randomUUID();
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

test("creates a stable cryptographic machine identity and names it only after authorization", async () => {
  await withDatabase(async db => {
    const first = await ensureMachineIdentity(db, "product-a");
    const again = await ensureMachineIdentity(db, "product-a");
    assert.equal(first.machineId, again.machineId);
    assert.equal(first.machineId, await machineIdForPublicKey(first.publicKey));
    await assert.rejects(() => renameMachine(db, "product-a", first.machineId, "Portable", {
      authorize: async () => false
    }), /authentification confirmée/);
    const named = await renameMachine(db, "product-a", first.machineId, "Portable", {
      authorize: async () => true
    });
    assert.equal(named.displayName, "Portable");
    assert.equal(named.machineId, first.machineId);
  });
});

test("namespaces every machine resource and inference engine uniquely", async () => {
  await withDatabase(async db => {
    const first = await ensureMachineIdentity(db, "product-a");
    const secondDb = await openPaillasseDatabase({ name: "machine-identity-second-" + crypto.randomUUID() });
    try {
      const second = await ensureMachineIdentity(secondDb, "product-a");
      assert.notEqual(first.machineId, second.machineId);
      assert.notEqual(inferenceEngineId(first.machineId, "profile-a"), inferenceEngineId(second.machineId, "profile-a"));
      assert.equal(machineResourceId(first.machineId, "engine", "profile-a"),
        "engine:" + first.machineId + ":profile-a");
    } finally { secondDb.close(); }
  });
});

test("links a second machine to the same participant identity through a signed QR payload", async () => {
  await withDatabase(async sourceDb => {
    const sourceIdentity = await createLocalParticipantIdentity(sourceDb, "product-a");
    const targetDb = await openPaillasseDatabase({ name: "machine-link-target-" + crypto.randomUUID() });
    try {
      const targetMachine = await ensureMachineIdentity(targetDb, "product-a");
      const request = await createMachineLinkRequest(targetDb, "product-a", targetMachine);
      const signedCertificate = await approveMachineLinkRequest(sourceIdentity, request);
      const scannedCertificate = decodeMachineLinkPayload(encodeMachineLinkPayload(signedCertificate));
      const linked = await acceptMachineLinkCertificate(targetDb, "product-a", targetMachine, scannedCertificate);
      assert.equal(linked.identityId, await participantIdentityId(sourceIdentity.publicKey));
      assert.equal((await loadLinkedParticipantIdentity(targetDb, "product-a")).identityId, sourceIdentity.identityId);
      const proof = await createMachineIdentityProof(targetMachine, linked, { action: "join-project", projectId: "p1" });
      assert.equal(await verifyMachineIdentityProof(proof), true);
      proof.payload.payload.projectId = "attacker";
      assert.equal(await verifyMachineIdentityProof(proof), false);
    } finally {
      targetDb.close();
      await new Promise(resolve => {
        const request = indexedDB.deleteDatabase(targetDb.name);
        request.onsuccess = resolve;
        request.onerror = resolve;
      });
    }
  });
});

test("rejects expired, substituted and replayed machine-link requests", async () => {
  await withDatabase(async targetDb => {
    const identity = await createLocalParticipantIdentity(targetDb, "product-a");
    const machine = await ensureMachineIdentity(targetDb, "product-a");
    const expired = await createMachineLinkRequest(targetDb, "product-a", machine, { now: 1_000_000 });
    await assert.rejects(() => approveMachineLinkRequest(identity, expired, { now: 2_000_000 }), /invalide ou expirée/);
    const request = await createMachineLinkRequest(targetDb, "product-a", machine);
    const certificate = await approveMachineLinkRequest(identity, request);
    const altered = structuredClone(certificate);
    altered.certificate.machineId = "machine:" + "0".repeat(64);
    await assert.rejects(() => acceptMachineLinkCertificate(targetDb, "product-a", machine, altered), /Certificat de liaison/);
    await acceptMachineLinkCertificate(targetDb, "product-a", machine, certificate);
    await assert.rejects(() => acceptMachineLinkCertificate(targetDb, "product-a", machine, certificate), /Certificat de liaison/);
  });
});

test("assigns a stable participant identity id and gates the human-readable name behind authentication", async () => {
  await withDatabase(async db => {
    const identity = await createLocalParticipantIdentity(db, "product-a");
    assert.equal(identity.identityId, await participantIdentityId(identity.publicKey));
    await assert.rejects(() => renameParticipantIdentity(db, "product-a", "Alice", {
      authorize: async () => false
    }), /authentification confirmée/);
    const named = await renameParticipantIdentity(db, "product-a", "Alice", {
      authorize: async () => true
    });
    assert.equal(named.identityId, identity.identityId);
    assert.equal(named.displayName, "Alice");
  });
});


test("qualifies machine-dependent gateways with the owning machine identity", () => {
  const localMachine = "machine:" + "e".repeat(64);
  const remoteMachine = "machine:" + "f".repeat(64);
  const routing = {
    routes: { llm: { mode: "gateway", gatewayId: "gateway-local" } },
    gateways: [{ id: "gateway-local", baseUrl: "https://gateway.example/v1", capabilities: ["llm"] }]
  };
  const local = resolveInferenceRoute({ task: "llm", routing, machineId: localMachine });
  assert.equal(local.machineId, localMachine);
  assert.equal(local.resourceId, "gateway:" + localMachine + ":gateway-local");
  const remote = normalizeInferenceRouting({
    ...routing, gateways: [{ ...routing.gateways[0], machineId: remoteMachine }]
  });
  assert.equal(remote.gateways[0].resourceId, "gateway:" + remoteMachine + ":gateway-local");
});

test("serializes and parses QR-ready machine-link payloads canonically", async () => {
  await withDatabase(async db => {
    const machine = await ensureMachineIdentity(db, "product-a");
    const request = await createMachineLinkRequest(db, "product-a", machine);
    const encoded = encodeMachineLinkPayload(request);
    assert.deepEqual(decodeMachineLinkPayload(encoded), request);
    assert.throws(() => decodeMachineLinkPayload("{broken"), /JSON valide/);
    assert.throws(() => decodeMachineLinkPayload(JSON.stringify({ protocol: "other", version: 1, type: "request" })), /inconnu/);
  });
});
