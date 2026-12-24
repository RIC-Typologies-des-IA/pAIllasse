import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  deleteProject,
  getProject,
  getSetting,
  getSettingRecord,
  listProjects,
  listTurns,
  openPaillasseDatabase,
  putProject,
  putSetting,
  putTurn
} from "../src/storage/indexeddb.js";
import {
  copyLegacyLocalPreferences,
  ICARE_PRODUCT_ID,
  migrateLegacyIcareDatabase
} from "../src/storage/legacy-icare-migration.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
let sequence = 0;
const unique = prefix => prefix + "-" + (++sequence);

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function createLegacyDatabase(name, { projects = [], turns = [], settings = [] } = {}) {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore("projects", { keyPath: "id" });
    const turnStore = db.createObjectStore("turns", { keyPath: "id" });
    turnStore.createIndex("projectId", "projectId");
    db.createObjectStore("settings", { keyPath: "id" });
  };
  const db = await requestResult(request);
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(["projects", "turns", "settings"], "readwrite");
    for (const project of projects) transaction.objectStore("projects").put(project);
    for (const turn of turns) transaction.objectStore("turns").put(turn);
    for (const setting of settings) transaction.objectStore("settings").put(setting);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  db.close();
}

async function readLegacyCounts(name) {
  const db = await requestResult(indexedDB.open(name));
  const result = {};
  for (const store of ["projects", "turns", "settings"]) {
    result[store] = await requestResult(db.transaction(store, "readonly").objectStore(store).count());
  }
  db.close();
  return result;
}

test("migrates ICARE projects, turns, workspace, experiments, laboratory and credential records", async () => {
  const sourceName = unique("icare-browser");
  const targetName = unique("paillasse-browser");
  const cryptoKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  await createLegacyDatabase(sourceName, {
    projects: [{
      id: "project-1",
      name: "Projet historique",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z"
    }],
    turns: [{
      id: "turn-1",
      projectId: "project-1",
      createdAt: "2026-01-02T00:00:00.000Z",
      user: "Question",
      assistant: "Réponse",
      experiment: { branchId: "branch-1" }
    }],
    settings: [
      { id: "workspace:project-1", referenceDocuments: [{ id: "attachment-1", dataBase64: "AA==" }] },
      { id: "experiments:project-1", branches: [{ id: "branch-1" }] },
      { id: "workflow:project-1", workflow: { schemaVersion: 1, steps: [] } },
      { id: "laboratory:workspace:project-1", promptLibrary: [{ id: "prompt-1" }], documents: {} },
      { id: "credential-encryption-key-v1", key: cryptoKey, algorithm: "AES-GCM", version: 1 },
      { id: "credential-vault-v1", text: { iv: "iv", ciphertext: "ciphertext" }, version: 1 }
    ]
  });

  const first = await migrateLegacyIcareDatabase({ sourceName, targetName });
  assert.equal(first.status, "migrated");
  assert.deepEqual(first.counts, { projects: 1, turns: 1, settings: 6 });

  const db = await openPaillasseDatabase({ name: targetName });
  const projects = await listProjects(db, ICARE_PRODUCT_ID);
  const turns = await listTurns(db, ICARE_PRODUCT_ID, "project-1");
  assert.equal(projects[0].title, "Projet historique");
  assert.equal(projects[0].source.database, sourceName);
  assert.equal(projects[0].payload.id, "project-1");
  assert.equal(turns[0].payload.assistant, "Réponse");
  assert.equal(turns[0].payload.experiment.branchId, "branch-1");

  const workspace = await getSetting(db, ICARE_PRODUCT_ID, "workspace:project-1");
  const laboratory = await getSetting(db, ICARE_PRODUCT_ID, "laboratory:workspace:project-1");
  const workflow = await getSettingRecord(db, ICARE_PRODUCT_ID, "workflow:project-1");
  assert.equal(workspace.referenceDocuments[0].dataBase64, "AA==");
  assert.equal(laboratory.promptLibrary[0].id, "prompt-1");
  assert.equal(workflow.projectId, "project-1");

  const credentialKey = await getSetting(db, ICARE_PRODUCT_ID, "credential-encryption-key-v1");
  assert.equal(credentialKey.key.algorithm.name, "AES-GCM");
  const vaultRecord = await getSettingRecord(db, ICARE_PRODUCT_ID, "credential-vault-v1");
  assert.equal(vaultRecord.value.text.ciphertext, "ciphertext");

  const second = await migrateLegacyIcareDatabase({ sourceName, targetDb: db });
  assert.equal(second.status, "already-migrated");
  assert.deepEqual(await readLegacyCounts(sourceName), { projects: 1, turns: 1, settings: 6 });
  db.close();
});

test("refuses to overwrite target product data and leaves the legacy source intact", async () => {
  const sourceName = unique("icare-browser");
  const targetName = unique("paillasse-browser");
  await createLegacyDatabase(sourceName, {
    projects: [{ id: "project-1", name: "Source" }]
  });
  const db = await openPaillasseDatabase({ name: targetName });
  await putProject(db, ICARE_PRODUCT_ID, { id: "project-1", title: "Déjà présent" });
  await assert.rejects(
    migrateLegacyIcareDatabase({ sourceName, targetDb: db }),
    /données pAIllasse existent déjà/
  );
  assert.equal((await readLegacyCounts(sourceName)).projects, 1);
  db.close();
});

test("reports a missing legacy database without manufacturing a source", async () => {
  const sourceName = unique("absent-icare-db");
  const result = await migrateLegacyIcareDatabase({ sourceName, targetName: unique("paillasse-browser") });
  assert.equal(result.status, "not-found");
  result.db.close();
});

test("copies theme and navigation preferences without deleting their legacy keys", () => {
  const values = new Map([
    ["icare-theme", "dark"],
    ["icare-navigation-state-v1", JSON.stringify({ lastProjectId: "project-1", projects: { "project-1": { branchId: "branch-1" } } })]
  ]);
  const storage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value)
  };
  const copied = copyLegacyLocalPreferences(storage, ICARE_PRODUCT_ID);
  assert.deepEqual(copied, { themeCopied: true, navigationCopied: true });
  assert.equal(storage.getItem("icare-theme"), "dark");
  assert.equal(storage.getItem("paillasse:theme:" + ICARE_PRODUCT_ID), "dark");
  assert.equal(JSON.parse(storage.getItem("paillasse:navigation:" + ICARE_PRODUCT_ID)).lastProjectId, "project-1");
});

test("isolates identical project identifiers by product and deletes only one product's data", async () => {
  const db = await openPaillasseDatabase({ name: unique("paillasse-browser") });
  const otherProduct = "org.ric.other-product";
  await putProject(db, ICARE_PRODUCT_ID, { id: "shared-id", title: "ICARE" });
  await putProject(db, otherProduct, { id: "shared-id", title: "Autre produit" });
  await putTurn(db, ICARE_PRODUCT_ID, { id: "turn-1", projectId: "shared-id", createdAt: "2026-01-01" });
  await putSetting(db, ICARE_PRODUCT_ID, "workspace:shared-id", { content: "ICARE" }, { projectId: "shared-id" });
  await putSetting(db, otherProduct, "workspace:shared-id", { content: "Autre produit" }, { projectId: "shared-id" });

  assert.equal((await getProject(db, ICARE_PRODUCT_ID, "shared-id")).title, "ICARE");
  assert.equal((await getProject(db, otherProduct, "shared-id")).title, "Autre produit");
  await deleteProject(db, ICARE_PRODUCT_ID, "shared-id");
  assert.equal(await getProject(db, ICARE_PRODUCT_ID, "shared-id"), undefined);
  assert.equal(await getProject(db, otherProduct, "shared-id").then(project => project.title), "Autre produit");
  assert.deepEqual(await listTurns(db, ICARE_PRODUCT_ID, "shared-id"), []);
  assert.equal(await getSetting(db, ICARE_PRODUCT_ID, "workspace:shared-id"), null);
  assert.equal((await getSetting(db, otherProduct, "workspace:shared-id")).content, "Autre produit");
  db.close();
});
