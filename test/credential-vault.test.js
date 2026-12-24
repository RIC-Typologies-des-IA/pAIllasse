import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  openProductDatabase, closeProductDatabase, get
} from "../src/storage/indexeddb.js";
import {
  saveCredential, loadCredential, listCredentialIds, deleteCredential,
  decryptCredentialPayload
} from "../src/security/credential-vault.js";

const indexedDBAvailable = typeof globalThis.indexedDB?.open === "function";
const testId = () => "vault-test-" + globalThis.crypto.randomUUID();

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database deletion was blocked."));
  });
}

test("stores provider secrets encrypted and round-trips them", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try {
    await saveCredential(database, "provider:llm", "top-secret-value");
    assert.equal(await loadCredential(database, "provider:llm"), "top-secret-value");
    const record = await get(database, "settings", "credential:provider:llm");
    assert.equal(JSON.stringify(record).includes("top-secret-value"), false);
    const key = await get(database, "settings", "security:credential-encryption-key:v1");
    assert.equal(await decryptCredentialPayload(key.key, record.encrypted), "top-secret-value");
    assert.deepEqual(await listCredentialIds(database), ["provider:llm"]);
  } finally {
    closeProductDatabase(database);
    await deleteDatabase("paillasse-" + productId);
  }
});

test("concurrent first writes converge on one encryption key", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try {
    await Promise.all([
      saveCredential(database, "provider:a", "secret-a"),
      saveCredential(database, "provider:b", "secret-b")
    ]);
    assert.equal(await loadCredential(database, "provider:a"), "secret-a");
    assert.equal(await loadCredential(database, "provider:b"), "secret-b");
  } finally {
    closeProductDatabase(database);
    await deleteDatabase("paillasse-" + productId);
  }
});

test("supports replacing and deleting individual credentials", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try {
    await saveCredential(database, "provider:a", "first");
    await saveCredential(database, "provider:a", "second");
    assert.equal(await loadCredential(database, "provider:a"), "second");
    await deleteCredential(database, "provider:a");
    assert.equal(await loadCredential(database, "provider:a"), "");
    await saveCredential(database, "provider:b", "");
    assert.deepEqual(await listCredentialIds(database), []);
  } finally {
    closeProductDatabase(database);
    await deleteDatabase("paillasse-" + productId);
  }
});

test("rejects malformed credential identifiers and values", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try {
    await assert.rejects(() => saveCredential(database, "../secret", "x"), /Identifiant de credential invalide/);
    await assert.rejects(() => saveCredential(database, "provider:a", { secret: true }), /Le secret doit être une chaîne/);
  } finally {
    closeProductDatabase(database);
    await deleteDatabase("paillasse-" + productId);
  }
});

