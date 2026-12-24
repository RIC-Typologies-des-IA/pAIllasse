import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  productDatabaseName, openProductDatabase, openExistingDatabaseReadOnly,
  closeProductDatabase, readAllFromStore, get, getAll, getAllByIndex, put, remove
} from "../src/storage/indexeddb.js";

const indexedDBAvailable = typeof globalThis.indexedDB?.open === "function";
const testId = () => "test-" + globalThis.crypto.randomUUID();

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database deletion was blocked."));
  });
}

test("derives an isolated database name from a stable product id", () => {
  assert.equal(productDatabaseName("assistant-icare"), "paillasse-assistant-icare");
  assert.throws(() => productDatabaseName("../icare"), /Identifiant produit invalide/);
  assert.throws(() => productDatabaseName(""), /Identifiant produit invalide/);
});

test("creates product-scoped stores and performs indexed CRUD", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const name = productDatabaseName(productId);
  const database = await openProductDatabase({ productId });
  try {
    assert.equal(database.name, name);
    assert.ok(database.objectStoreNames.contains("projects"));
    assert.ok(database.objectStoreNames.contains("documents"));
    assert.ok(database.transaction("documents").objectStore("documents").indexNames.contains("scope"));
    assert.ok(database.transaction("documents").objectStore("documents").indexNames.contains("projectId"));
    assert.ok(database.objectStoreNames.contains("messages"));
    assert.ok(database.objectStoreNames.contains("conversations"));
    assert.ok(database.transaction("messages").objectStore("messages").indexNames.contains("conversationId"));
    assert.ok(database.objectStoreNames.contains("artifacts"));
    assert.ok(database.objectStoreNames.contains("experiments"));
    assert.ok(database.objectStoreNames.contains("operations"));
    assert.ok(database.objectStoreNames.contains("settings"));
    assert.ok(database.objectStoreNames.contains("blobs"));

    await put(database, "projects", { id: "project-a", title: "A" });
    await put(database, "messages", { id: "message-a", projectId: "project-a", branchId: "main", text: "hello" });
    await put(database, "messages", { id: "message-b", projectId: "project-b", branchId: "main", text: "other" });
    await put(database, "artifacts", { id: "prompt-a", projectId: "project-a", kind: "prompt" });

    assert.equal((await get(database, "projects", "project-a")).title, "A");
    assert.deepEqual((await getAllByIndex(database, "messages", "projectId", "project-a")).map(item => item.id), ["message-a"]);
    assert.equal((await getAllByIndex(database, "artifacts", "kind", "prompt")).length, 1);
    assert.equal((await getAll(database, "messages")).length, 2);
    assert.equal((await readAllFromStore(database, "projects")).length, 1);

    await remove(database, "messages", "message-a");
    assert.equal(await get(database, "messages", "message-a"), undefined);
  } finally {
    closeProductDatabase(database);
    await deleteDatabase(name);
  }
});

test("rejects unknown stores and indexes", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try {
    await assert.rejects(() => get(database, "unknown", "x"), /Magasin de données inconnu/);
    await assert.rejects(() => getAllByIndex(database, "projects", "missing", "x"), /Index inconnu/);
  } finally {
    closeProductDatabase(database);
    await deleteDatabase(productDatabaseName(productId));
  }
});

test("opens an existing database without creating a missing legacy database", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const name = productDatabaseName(productId);
  const created = await openProductDatabase({ productId });
  closeProductDatabase(created);
  const existing = await openExistingDatabaseReadOnly({ name });
  assert.equal(existing.name, name);
  assert.equal(existing.hasStore("projects"), true);
  assert.equal((await existing.getAll("projects")).length, 0);
  assert.equal(typeof existing.transaction, "undefined");
  closeProductDatabase(existing);
  const missingName = "missing-" + globalThis.crypto.randomUUID();
  assert.equal(await openExistingDatabaseReadOnly({ name: missingName }), null);
  await deleteDatabase(name);
});

test("does not silently fall back when IndexedDB is unavailable", async () => {
  await assert.rejects(
    openProductDatabase({ productId: "sample", indexedDBImpl: null }),
    /IndexedDB n'est pas disponible/
  );
});


test("upgrades an existing v1 database additively without changing legacy messages", { skip: !indexedDBAvailable }, async () => {
  const productId = testId();
  const name = productDatabaseName(productId);
  await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const messages = request.result.createObjectStore("messages", { keyPath: "id" });
      messages.createIndex("projectId", "projectId", { unique: false });
      messages.createIndex("branchId", "branchId", { unique: false });
      messages.createIndex("createdAt", "createdAt", { unique: false });
    };
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("messages", "readwrite");
      transaction.objectStore("messages").put({
        id: "legacy-message", projectId: "project-legacy", branchId: "main",
        text: "Ne pas modifier", createdAt: "2026-01-01T00:00:00.000Z"
      });
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
    request.onerror = () => reject(request.error);
  });
  const upgraded = await openProductDatabase({ productId });
  try {
    assert.equal(upgraded.version, 3);
    assert.ok(upgraded.objectStoreNames.contains("conversations"));
    assert.ok(upgraded.objectStoreNames.contains("documents"));
    assert.ok(upgraded.transaction("documents").objectStore("documents").indexNames.contains("scope"));
    assert.ok(upgraded.transaction("messages").objectStore("messages").indexNames.contains("conversationId"));
    assert.deepEqual(await get(upgraded, "messages", "legacy-message"), {
      id: "legacy-message", projectId: "project-legacy", branchId: "main",
      text: "Ne pas modifier", createdAt: "2026-01-01T00:00:00.000Z"
    });
  } finally { closeProductDatabase(upgraded); await deleteDatabase(name); }
});
