import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  openProductDatabase, openExistingDatabaseReadOnly, closeProductDatabase,
  get, getAll, readAllFromStore
} from "../src/storage/indexeddb.js";
import { importIcareBrowserV1 } from "../src/migrations/icare-browser-v1.js";
import { loadCredential } from "../src/security/credential-vault.js";

const unique = prefix => prefix + "-" + globalThis.crypto.randomUUID();

function openLegacyDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("projects", { keyPath: "id" });
      const turns = database.createObjectStore("turns", { keyPath: "id" });
      turns.createIndex("projectId", "projectId", { unique: false });
      database.createObjectStore("settings", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function writeLegacyRecord(database, storeName, record) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(record);
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Test database deletion was blocked."));
  });
}

async function makeLegacyCredentialVault(database, value) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  await writeLegacyRecord(database, "settings", {
    id: "credential-encryption-key-v1", key, algorithm: "AES-GCM", version: 1
  });
  await writeLegacyRecord(database, "settings", {
    id: "credential-vault-v1",
    version: 1,
    text: { algorithm: "AES-GCM", version: 1, iv: Array.from(iv), ciphertext: Array.from(new Uint8Array(ciphertext)) },
    audio: null,
    scoring: null
  });
}

test("does not create an empty database when a legacy database is absent", async () => {
  const name = unique("missing-icare");
  assert.equal(await openExistingDatabaseReadOnly({ name }), null);
  const names = (await indexedDB.databases()).map(database => database.name);
  assert.equal(names.includes(name), false);
});

test("imports projects, turns and legacy project settings without mutating the source", async () => {
  const legacyName = unique("icare-browser");
  const productId = unique("assistant-icare");
  const legacy = await openLegacyDatabase(legacyName);
  const product = await openProductDatabase({ productId });
  try {
    await writeLegacyRecord(legacy, "projects", { id: "project-1", name: "Historical project", createdAt: "2025-01-01" });
    await writeLegacyRecord(legacy, "turns", { id: "turn-1", projectId: "project-1", role: "user", content: "Bonjour." });
    await writeLegacyRecord(legacy, "settings", { id: "workspace:project-1", value: { notes: ["legacy"] } });
    await writeLegacyRecord(legacy, "settings", { id: "experiments:project-1", value: { branches: [] } });
    await writeLegacyRecord(legacy, "settings", { id: "theme", value: "dark" });

    const report = await importIcareBrowserV1({
      legacyDatabase: legacy, productDatabase: product, productId, legacyDatabaseName: legacyName
    });
    assert.deepEqual(report.imported, { projects: 1, messages: 1, artifacts: 1, experiments: 1, settings: 1 });
    assert.equal(report.conflicts.length, 0);
    assert.equal((await get(product, "projects", "project-1")).legacyRecord.name, "Historical project");
    assert.equal((await get(product, "messages", "turn-1")).legacyRecord.content, "Bonjour.");
    assert.equal((await get(product, "artifacts", "legacy-workspace:project-1")).legacyRecord.value.notes[0], "legacy");
    assert.equal((await get(product, "experiments", "legacy-experiments:project-1")).legacyRecord.value.branches.length, 0);
    assert.equal((await get(product, "settings", "theme")).legacyRecord.value, "dark");

    assert.equal((await readAllFromStore(legacy, "projects")).length, 1);
    assert.equal((await readAllFromStore(legacy, "turns")).length, 1);
    assert.equal((await readAllFromStore(legacy, "settings")).length, 5);
  } finally {
    closeProductDatabase(legacy);
    closeProductDatabase(product);
    await deleteDatabase(legacyName);
    await deleteDatabase("paillasse-" + productId);
  }
});

test("is idempotent and reports conflicting destination identifiers", async () => {
  const legacyName = unique("icare-browser");
  const productId = unique("assistant-icare");
  const legacy = await openLegacyDatabase(legacyName);
  const product = await openProductDatabase({ productId });
  try {
    await writeLegacyRecord(legacy, "projects", { id: "project-1", name: "Source" });
    const first = await importIcareBrowserV1({ legacyDatabase: legacy, productDatabase: product, productId, legacyDatabaseName: legacyName });
    assert.equal(first.imported.projects, 1);
    const second = await importIcareBrowserV1({ legacyDatabase: legacy, productDatabase: product, productId, legacyDatabaseName: legacyName });
    assert.equal(second.imported.projects, 0);
    assert.deepEqual(second.skipped, [{ store: "projects", id: "project-1", reason: "already-imported" }]);

    await writeLegacyRecord(legacy, "projects", { id: "project-2", name: "Conflict" });
    const { add } = await import("../src/storage/indexeddb.js");
    await add(product, "projects", { id: "project-2", productId, name: "Existing target record" });
    const third = await importIcareBrowserV1({ legacyDatabase: legacy, productDatabase: product, productId, legacyDatabaseName: legacyName });
    assert.ok(third.conflicts.some(conflict => conflict.id === "project-2" && conflict.reason === "target-id-already-used"));
  } finally {
    closeProductDatabase(legacy);
    closeProductDatabase(product);
    await deleteDatabase(legacyName);
    await deleteDatabase("paillasse-" + productId);
  }
});

test("re-encrypts historical credentials with a new product key", async () => {
  const legacyName = unique("icare-browser");
  const productId = unique("assistant-icare");
  const legacy = await openLegacyDatabase(legacyName);
  const product = await openProductDatabase({ productId });
  try {
    await makeLegacyCredentialVault(legacy, "legacy-api-secret");
    const report = await importIcareBrowserV1({
      legacyDatabase: legacy, productDatabase: product, productId, legacyDatabaseName: legacyName
    });
    assert.deepEqual(report.credentials, { migrated: ["text"], skipped: [] });
    assert.equal(await loadCredential(product, "text"), "legacy-api-secret");
    assert.equal((await getAll(product, "settings")).some(record => record.id === "credential-encryption-key-v1"), false);
    assert.ok(await get(legacy, "settings", "credential-encryption-key-v1"));
  } finally {
    closeProductDatabase(legacy);
    closeProductDatabase(product);
    await deleteDatabase(legacyName);
    await deleteDatabase("paillasse-" + productId);
  }
});

test("rejects a destination database that belongs to another product", async () => {
  const legacyName = unique("icare-browser");
  const legacy = await openLegacyDatabase(legacyName);
  const product = await openProductDatabase({ productId: "different-product" });
  try {
    await assert.rejects(() => importIcareBrowserV1({
      legacyDatabase: legacy, productDatabase: product, productId: "assistant-icare"
    }), /ne correspond pas au produit/);
  } finally {
    closeProductDatabase(legacy);
    closeProductDatabase(product);
    await deleteDatabase(legacyName);
    await deleteDatabase("paillasse-different-product");
  }
});
