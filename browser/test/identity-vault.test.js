import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase, getSetting } from "../src/storage/indexeddb.js";
import {
  createLocalParticipantIdentity, loadLocalParticipantIdentity,
  createProjectIdentity, loadProjectIdentity, signCanonicalPayload,
  verifyCanonicalPayload, canonicalJson
} from "../src/collaboration/identity-vault.js";
import { loadCredential } from "../src/security/credential-vault.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

async function withDatabase(run) {
  const name = "identity-test-" + crypto.randomUUID();
  const productId = "org.ric.identity-test";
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

test("creates a durable participant identity with a non-exportable signing key", async () => {
  await withDatabase(async (db, productId) => {
    const identity = await createLocalParticipantIdentity(db, productId);
    assert.equal(identity.privateKey.extractable, false);
    assert.equal(identity.privateKey.algorithm.name, "ECDSA");
    const payload = { action: "test", project: "project-a" };
    const signature = await signCanonicalPayload(identity.privateKey, payload);
    assert.equal(await verifyCanonicalPayload(identity.publicKey, payload, signature), true);
    const restored = await loadLocalParticipantIdentity(db, productId);
    assert.deepEqual(restored.publicKey, identity.publicKey);
    assert.equal(restored.privateKey.extractable, false);
  });
});

test("isolates project owner identities by product and project", async () => {
  await withDatabase(async (db, productId) => {
    const first = await createProjectIdentity(db, productId, "project-a");
    const same = await loadProjectIdentity(db, productId, "project-a");
    const second = await createProjectIdentity(db, productId, "project-b");
    const otherProduct = await createProjectIdentity(db, "org.ric.other-product", "project-a");
    assert.deepEqual(same.publicKey, first.publicKey);
    assert.notDeepEqual(second.publicKey, first.publicKey);
    assert.notDeepEqual(otherProduct.publicKey, first.publicKey);
  });
});

test("reuses the migrated non-exportable ICARE vault key without rewriting the legacy record", async () => {
  await withDatabase(async (db, productId) => {
    const legacyKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put({
      productId, key: "credential-encryption-key-v1", projectId: null,
      value: { id: "credential-encryption-key-v1", key: legacyKey, algorithm: "AES-GCM", version: 1 },
      schemaVersion: 1, updatedAt: new Date().toISOString()
    });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    const identity = await createLocalParticipantIdentity(db, productId);
    const serialized = await loadCredential(db, productId, identity.privateKeyCredentialId);
    assert.ok(JSON.parse(serialized).d);
    const preserved = await getSetting(db, productId, "credential-encryption-key-v1");
    assert.equal(preserved.key.algorithm.name, "AES-GCM");
    assert.equal(preserved.key.extractable, false);
  });
});

test("canonical JSON is deterministic and rejects non-JSON values", () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
  assert.throws(() => canonicalJson({ date: new Date() }), /objet JSON simple/);
});
