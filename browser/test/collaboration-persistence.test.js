import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase, putProject, getProject } from "../src/storage/indexeddb.js";
import { openSharedDocument } from "../src/collaboration/shared-document.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

async function withDatabase(run) {
  const name = "collaboration-doc-" + crypto.randomUUID();
  const productId = "org.ric.collaboration-test";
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

test("persists and restores a Yjs document through the product-scoped append-only journal", async () => {
  await withDatabase(async (db, productId) => {
    await putProject(db, productId, { id: "project-a", title: "Projet conservé" });
    const shared = await openSharedDocument({ database: db, productId, projectId: "project-a", resourceId: "guide" });
    shared.text.insert(0, "Texte partagé et conservé.");
    shared.metadata.set("language", "fr");
    await shared.flush();
    await shared.close();
    const restored = await openSharedDocument({ database: db, productId, projectId: "project-a", resourceId: "guide" });
    assert.equal(restored.text.toString(), "Texte partagé et conservé.");
    assert.equal(restored.metadata.get("language"), "fr");
    assert.equal((await getProject(db, productId, "project-a")).title, "Projet conservé");
    await restored.close();
  });
});

test("isolates documents by both product, project and resource", async () => {
  await withDatabase(async (db, productId) => {
    const first = await openSharedDocument({ database: db, productId, projectId: "project-a", resourceId: "document-a" });
    const second = await openSharedDocument({ database: db, productId, projectId: "project-a", resourceId: "document-b" });
    const third = await openSharedDocument({ database: db, productId, projectId: "project-b", resourceId: "document-a" });
    first.text.insert(0, "A"); second.text.insert(0, "B"); third.text.insert(0, "C");
    await Promise.all([first.flush(), second.flush(), third.flush()]);
    await Promise.all([first.close(), second.close(), third.close()]);
    const restored = await openSharedDocument({ database: db, productId, projectId: "project-a", resourceId: "document-a" });
    assert.equal(restored.text.toString(), "A");
    await restored.close();
    const otherProduct = await openSharedDocument({ database: db, productId: "org.ric.other", projectId: "project-a", resourceId: "document-a" });
    assert.equal(otherProduct.text.toString(), "");
    await otherProduct.close();
  });
});

test("rejects invalid identifiers before reading or writing IndexedDB", async () => {
  await withDatabase(async (db, productId) => {
    await assert.rejects(() => openSharedDocument({ database: db, productId: "", projectId: "project-a", resourceId: "guide" }), /identifiant de produit/);
    await assert.rejects(() => openSharedDocument({ database: db, productId, projectId: "", resourceId: "guide" }), /identifiant de projet/);
    await assert.rejects(() => openSharedDocument({ database: db, productId, projectId: "project-a", resourceId: "../guide" }), /Identifiant de ressource/);
  });
});

test("supports a remote-only Yjs document without reading or writing IndexedDB", async () => {
  const source = await openSharedDocument({
    database: null,
    productId: "org.ric.remote-test",
    projectId: "project-remote",
    resourceId: "document-remote",
    persistLocally: false
  });
  const restored = await openSharedDocument({
    database: null,
    productId: "org.ric.remote-test",
    projectId: "project-remote",
    resourceId: "document-remote",
    persistLocally: false
  });
  try {
    source.text.insert(0, "Version conservée sur la gateway.");
    source.metadata.set("storage", "remote");
    await source.flush();
    const snapshot = source.encodeStateAsUpdate();
    restored.applySnapshot(snapshot, { persistLocally: false });
    assert.equal(restored.text.toString(), "Version conservée sur la gateway.");
    assert.equal(restored.metadata.get("storage"), "remote");
    restored.text.insert(restored.text.length, " Mise à jour distante.");
    await restored.flush();
    assert.equal(restored.persistLocally, false);
  } finally {
    await Promise.all([source.close(), restored.close()]);
  }
});
