import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  openProductDatabase, closeProductDatabase, get, put
} from "../src/storage/indexeddb.js";
import {
  saveCredential, loadCredential, listCredentialIds, deleteCredential,
  migrateLegacyCredentialVault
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

test("migrates legacy encrypted fields without copying the old key", { skip: !indexedDBAvailable }, async () => {
  const legacyId = testId(), productId = testId();
  const legacy = await openProductDatabase({ productId: legacyId });
  const product = await openProductDatabase({ productId });
  try {
    await saveCredential(legacy, "legacy-seed", "temporary");
    const oldKey = await get(legacy, "settings", "security:credential-encryption-key:v1");
    const { saveCredential: save } = await import("../src/security/credential-vault.js");
    await save(legacy, "text", "legacy text key");
    const encryptedText = await get(legacy, "settings", "credential:text");
    await put(legacy, "settings", { id: "credential-encryption-key-v1", key: oldKey.key, algorithm: "AES-GCM", version: 1 });
    await put(legacy, "settings", {
      id: "credential-vault-v1", text: encryptedText.encrypted, audio: null, scoring: null, version: 1
    });

    const result = await migrateLegacyCredentialVault(legacy, product);
    assert.deepEqual(result, { migrated: ["text"], skipped: [] });
    assert.equal(await loadCredential(product, "text"), "legacy text key");
    assert.notEqual(
      (await get(legacy, "settings", "credential-encryption-key-v1")).key,
      (await get(product, "settings", "security:credential-encryption-key:v1")).key
    );
  } finally {
    closeProductDatabase(legacy);
    closeProductDatabase(product);
    await deleteDatabase("paillasse-" + legacyId);
    await deleteDatabase("paillasse-" + productId);
  }
});
