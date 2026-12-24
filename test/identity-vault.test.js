import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  openProductDatabase, closeProductDatabase, get
} from "../src/storage/indexeddb.js";
import {
  createLocalParticipantIdentity, loadLocalParticipantIdentity,
  createProjectIdentity, loadProjectIdentity,
  createSessionIdentityProof, verifySessionIdentityProof, canonicalJson
} from "../src/collaboration/identity-vault.js";

const testId = () => "identity-test-" + globalThis.crypto.randomUUID();

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("La suppression de la base de test est bloquée."));
  });
}

async function withDatabase(callback) {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try { await callback(database, productId); }
  finally {
    closeProductDatabase(database);
    await deleteDatabase("paillasse-" + productId);
  }
}

test("persists non-exportable participant and project identity keys in IndexedDB", async () => {
  await withDatabase(async (database, projectId) => {
    const participant = await createLocalParticipantIdentity(database);
    const participantReloaded = await loadLocalParticipantIdentity(database);
    const owner = await createProjectIdentity(database, projectId);
    const ownerReloaded = await loadProjectIdentity(database, projectId);

    assert.equal(participant.privateKey.extractable, false);
    assert.equal(owner.privateKey.extractable, false);
    assert.equal(participantReloaded.publicKey.x, participant.publicKey.x);
    assert.equal(participantReloaded.publicKey.y, participant.publicKey.y);
    assert.equal(ownerReloaded.publicKey.x, owner.publicKey.x);
    assert.equal(ownerReloaded.projectId, projectId);
    assert.equal(Object.hasOwn(participant.publicKey, "d"), false);
    const participantRecord = await get(database, "settings", "identity:participant:v1");
    assert.equal(Object.hasOwn(participantRecord, "privateKey"), false);
    const encryptedPrivateKey = await get(database, "settings", "credential:" + participantRecord.privateKeyCredentialId);
    assert.ok(encryptedPrivateKey?.encrypted, "la clé privée doit être chiffrée au repos via le coffre de credentials");
  });
});

test("concurrent first identity creation converges on one stored key", async () => {
  await withDatabase(async database => {
    const [first, second] = await Promise.all([
      createLocalParticipantIdentity(database),
      createLocalParticipantIdentity(database)
    ]);
    assert.equal(first.publicKey.x, second.publicKey.x);
    assert.equal(first.publicKey.y, second.publicKey.y);
  });
});

test("creates session proofs bound to project, Nostr key and signaling session", async () => {
  await withDatabase(async (database, projectId) => {
    const identity = await createLocalParticipantIdentity(database);
    const sessionPublicKey = "a".repeat(64);
    const signalingSessionId = globalThis.crypto.randomUUID();
    const proof = await createSessionIdentityProof({
      identity, projectId, sessionPublicKey, signalingSessionId
    });
    const verified = await verifySessionIdentityProof(proof, {
      projectId, sessionPublicKey, signalingSessionId
    });
    assert.equal(verified.valid, true);
    assert.equal(verified.identityPublicKey.x, identity.publicKey.x);

    const wrongSession = await verifySessionIdentityProof(proof, {
      projectId, sessionPublicKey, signalingSessionId: globalThis.crypto.randomUUID()
    });
    assert.equal(wrongSession.valid, false);

    const tampered = structuredClone(proof);
    tampered.proof.sessionPublicKey = "b".repeat(64);
    const invalid = await verifySessionIdentityProof(tampered, {
      projectId, sessionPublicKey, signalingSessionId
    });
    assert.equal(invalid.valid, false);
  });
});

test("canonical JSON is independent of object insertion order", () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
  assert.notEqual(canonicalJson({ a: 1, b: 2 }), canonicalJson({ a: 2, b: 1 }));
});
