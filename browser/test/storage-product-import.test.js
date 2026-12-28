import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  commitProductImportBatch,
  countProductRecords,
  getMigrationMarker,
  listProjects,
  openExistingDatabaseReadOnly,
  openPaillasseDatabase
} from "../src/storage/indexeddb.js";

let sequence = 0;
const unique = prefix => prefix + "-" + (++sequence);

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function createSource(name) {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore("projects", { keyPath: "id" });
    db.createObjectStore("opaque", { keyPath: "id" });
  };
  const db = await requestResult(request);
  await new Promise((resolve, reject) => {
    const tx = db.transaction(["projects", "opaque"], "readwrite");
    tx.objectStore("projects").put({ id: "p1", name: "Historique" });
    tx.objectStore("opaque").put({ id: "opaque-1", payload: { retained: true } });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

test("read-only access does not create a missing historical database", async () => {
  const name = unique("missing-history");
  const source = await openExistingDatabaseReadOnly({ name });
  assert.equal(source, null);
  const names = (await indexedDB.databases()).map(item => item.name);
  assert.ok(!names.includes(name));
});

test("read-only access exposes only metadata and read methods", async () => {
  const name = unique("legacy-source");
  await createSource(name);
  const source = await openExistingDatabaseReadOnly({ name });
  assert.equal(source.name, name);
  assert.equal(source.version, 1);
  assert.equal(source.hasStore("projects"), true);
  assert.equal(source.hasStore("missing"), false);
  assert.deepEqual(await source.get("projects", "p1"), { id: "p1", name: "Historique" });
  assert.deepEqual(await source.getAll("opaque"), [{ id: "opaque-1", payload: { retained: true } }]);
  assert.equal("put" in source, false);
  assert.equal("database" in source, false);
  source.close();
});

test("an import batch and its marker commit atomically and reject overwrites", async () => {
  const db = await openPaillasseDatabase({ name: unique("paillasse-target") });
  const productId = "org.ric.test-product";
  const marker = { id: "legacy:v1:projects", productId, recordCount: 1 };
  await commitProductImportBatch(db, {
    productId,
    storeName: "projects",
    records: [{ productId, id: "p1", title: "Imported" }],
    marker
  });
  assert.equal((await listProjects(db, productId))[0].title, "Imported");
  assert.equal(await countProductRecords(db, "projects", productId), 1);
  await assert.rejects(countProductRecords(db, "messages", productId), /non indexé par produit/);
  assert.deepEqual(await getMigrationMarker(db, marker.id), marker);
  await assert.rejects(commitProductImportBatch(db, {
    productId,
    storeName: "projects",
    records: [{ productId, id: "p1", title: "Overwrite" }],
    marker: { id: "legacy:v2:projects", productId }
  }));
  assert.equal((await listProjects(db, productId))[0].title, "Imported");
  assert.equal(await getMigrationMarker(db, "legacy:v2:projects"), undefined);
  db.close();
});

test("an import batch refuses records or markers belonging to another product", async () => {
  const db = await openPaillasseDatabase({ name: unique("paillasse-target") });
  await assert.rejects(commitProductImportBatch(db, {
    productId: "org.ric.product-a",
    storeName: "projects",
    records: [{ productId: "org.ric.product-b", id: "p1" }],
    marker: { id: "bad-marker", productId: "org.ric.product-a" }
  }), /hors du produit attendu/);
  await assert.rejects(commitProductImportBatch(db, {
    productId: "org.ric.product-a",
    storeName: "projects",
    records: [],
    marker: { id: "bad-marker", productId: "org.ric.product-b" }
  }), /productId attendu/);
  db.close();
});
