import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openProductDatabase, closeProductDatabase, productDatabaseName, get, put } from "../src/storage/indexeddb.js";
import { createBlock, applyBlockTransaction } from "../src/documents/block-model.js";
import {
  createPersonalBlockDocument, listPersonalBlockDocuments, loadPersonalBlockDocument,
  savePersonalBlockDocument, deletePersonalBlockDocument
} from "../src/documents/repository.js";

const testId = () => "block-doc-" + globalThis.crypto.randomUUID();

async function withDatabase(run) {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try { await run(database); }
  finally {
    closeProductDatabase(database);
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(productDatabaseName(productId));
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("personal block documents persist and reload without changing their scope", async () => {
  await withDatabase(async database => {
    const created = await createPersonalBlockDocument(database, {
      title: "Notes de laboratoire",
      blocks: [createBlock("paragraph", { id: "p-1", text: "Première note" })]
    });
    assert.equal(created.revision, 0);
    assert.deepEqual(await listPersonalBlockDocuments(database), [{
      id: created.document.id,
      title: "Notes de laboratoire",
      revision: 0,
      updatedAt: created.updatedAt
    }]);
    const loaded = await loadPersonalBlockDocument(database, created.document.id);
    assert.deepEqual(loaded.document, created.document);
    assert.equal(loaded.revision, 0);

    const edited = applyBlockTransaction(loaded.document, {
      expectedRevision: 0,
      operations: [{ type: "update", blockId: "p-1", patch: { text: "Note modifiée" } }]
    });
    const saved = await savePersonalBlockDocument(database, edited, { expectedRevision: loaded.revision });
    assert.equal(saved.revision, 1);
    assert.equal(saved.document.blocks[0].text, "Note modifiée");
    assert.equal(saved.document.revision, 1);

    const reloaded = await loadPersonalBlockDocument(database, created.document.id);
    assert.equal(reloaded.document.blocks[0].text, "Note modifiée");
    assert.equal(reloaded.revision, 1);
  });
});

test("stale tabs cannot overwrite a newer personal document revision", async () => {
  await withDatabase(async database => {
    const created = await createPersonalBlockDocument(database, {
      title: "Concurrence",
      blocks: [createBlock("paragraph", { id: "p-1", text: "Base" })]
    });
    const tabA = await loadPersonalBlockDocument(database, created.document.id);
    const tabB = await loadPersonalBlockDocument(database, created.document.id);
    const savedA = applyBlockTransaction(tabA.document, {
      expectedRevision: 0,
      operations: [{ type: "update", blockId: "p-1", patch: { text: "Version A" } }]
    });
    await savePersonalBlockDocument(database, savedA, { expectedRevision: tabA.revision });

    const savedB = applyBlockTransaction(tabB.document, {
      expectedRevision: 0,
      operations: [{ type: "update", blockId: "p-1", patch: { text: "Version B" } }]
    });
    await assert.rejects(
      savePersonalBlockDocument(database, savedB, { expectedRevision: tabB.revision }),
      /autre onglet/
    );
    assert.equal((await loadPersonalBlockDocument(database, created.document.id)).document.blocks[0].text, "Version A");
  });
});

test("deletion is explicit and invalid records are never silently overwritten", async () => {
  await withDatabase(async database => {
    const created = await createPersonalBlockDocument(database, { title: "À supprimer" });
    assert.equal(await deletePersonalBlockDocument(database, created.document.id), true);
    assert.equal(await loadPersonalBlockDocument(database, created.document.id), null);
    assert.equal(await deletePersonalBlockDocument(database, created.document.id), false);
  });
});

test("corrupt document revisions are rejected and preserved without repair", async () => {
  await withDatabase(async database => {
    const created = await createPersonalBlockDocument(database, { title: "Données à préserver" });
    const record = await get(database, "documents", created.document.id);
    await put(database, "documents", {
      ...record,
      document: { ...record.document, revision: 42 }
    });
    await assert.rejects(loadPersonalBlockDocument(database, created.document.id), /révision du contenu/);
    const preserved = await get(database, "documents", created.document.id);
    assert.equal(preserved.document.revision, 42);
    assert.equal(preserved.revision, 0);
  });
});
