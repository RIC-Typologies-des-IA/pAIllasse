import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase, getDocument, putDocument, deleteProject } from "../src/storage/indexeddb.js";
import { createBlock, applyBlockTransaction } from "../src/documents/block-model.js";
import {
  createPersonalBlockDocument, listPersonalBlockDocuments, loadPersonalBlockDocument,
  savePersonalBlockDocument, deletePersonalBlockDocument,
  addPersonalDocumentAnnotation, replyToPersonalDocumentAnnotation,
  setPersonalDocumentAnnotationResolved
} from "../src/documents/repository.js";
import { createAnnotationThread } from "../src/documents/annotations.js";

async function withDatabase(run) {
  const name = "block-doc-" + crypto.randomUUID();
  const productId = "org.ric.documents-test";
  const database = await openPaillasseDatabase({ name });
  try { await run(database, productId); }
  finally {
    database.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("personal block documents persist and reload without changing their scope", async () => {
  await withDatabase(async (database, productId) => {
    const created = await createPersonalBlockDocument(database, productId, "owner-a", {
      title: "Notes de laboratoire",
      blocks: [createBlock("paragraph", { id: "p-1", text: "Première note" })]
    });
    assert.equal(created.revision, 0);
    assert.deepEqual(await listPersonalBlockDocuments(database, productId, "owner-a"), [{
      id: created.document.id, title: "Notes de laboratoire", revision: 0, updatedAt: created.updatedAt
    }]);
    assert.deepEqual(await listPersonalBlockDocuments(database, productId, "owner-b"), []);
    const loaded = await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id);
    assert.deepEqual(loaded.document, created.document);
    assert.equal(loaded.revision, 0);
    await assert.rejects(() => loadPersonalBlockDocument(database, productId, "owner-b", created.document.id), /invalide/);

    const edited = applyBlockTransaction(loaded.document, {
      expectedRevision: 0,
      operations: [{ type: "update", blockId: "p-1", patch: { text: "Note modifiée" } }]
    });
    const saved = await savePersonalBlockDocument(database, productId, "owner-a", edited, { expectedRevision: loaded.revision });
    assert.equal(saved.revision, 1);
    assert.equal(saved.document.blocks[0].text, "Note modifiée");
    assert.equal(saved.document.revision, 1);
    const reloaded = await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id);
    assert.equal(reloaded.document.blocks[0].text, "Note modifiée");
    assert.equal(reloaded.revision, 1);
  });
});

test("stale tabs cannot overwrite a newer personal document revision", async () => {
  await withDatabase(async (database, productId) => {
    const created = await createPersonalBlockDocument(database, productId, "owner-a", {
      title: "Concurrence",
      blocks: [createBlock("paragraph", { id: "p-1", text: "Base" })]
    });
    const tabA = await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id);
    const tabB = await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id);
    const savedA = applyBlockTransaction(tabA.document, {
      expectedRevision: 0,
      operations: [{ type: "update", blockId: "p-1", patch: { text: "Version A" } }]
    });
    await savePersonalBlockDocument(database, productId, "owner-a", savedA, { expectedRevision: tabA.revision });
    const savedB = applyBlockTransaction(tabB.document, {
      expectedRevision: 0,
      operations: [{ type: "update", blockId: "p-1", patch: { text: "Version B" } }]
    });
    await assert.rejects(
      savePersonalBlockDocument(database, productId, "owner-a", savedB, { expectedRevision: tabB.revision }),
      /autre onglet/
    );
    assert.equal((await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id)).document.blocks[0].text, "Version A");
  });
});

test("deletion is explicit and invalid records are never silently overwritten", async () => {
  await withDatabase(async (database, productId) => {
    const created = await createPersonalBlockDocument(database, productId, "owner-a", { title: "À supprimer" });
    assert.equal(await deletePersonalBlockDocument(database, productId, "owner-a", created.document.id), true);
    assert.equal(await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id), null);
    assert.equal(await deletePersonalBlockDocument(database, productId, "owner-a", created.document.id), false);

    const corrupt = await createPersonalBlockDocument(database, productId, "owner-a", { title: "Données à préserver" });
    const record = await getDocument(database, productId, corrupt.document.id);
    await putDocument(database, productId, { ...record, document: { ...record.document, revision: 42 } });
    await assert.rejects(loadPersonalBlockDocument(database, productId, "owner-a", corrupt.document.id), /révision du contenu/);
    const preserved = await getDocument(database, productId, corrupt.document.id);
    assert.equal(preserved.document.revision, 42);
    assert.equal(preserved.revision, 0);
  });
});

test("project deletion removes project documents but preserves personal documents", async () => {
  await withDatabase(async (database, productId) => {
    await putDocument(database, productId, {
      id: "project-doc", projectId: "project-a", ownerId: "owner-a",
      scope: "project", visibility: "project", revision: 0,
      document: { schema: "paillasse/blocks", version: 1, id: "project-doc", title: "Projet", revision: 0, blocks: [] }
    });
    const personal = await createPersonalBlockDocument(database, productId, "owner-a", { title: "Privé" });
    await deleteProject(database, productId, "project-a");
    assert.equal(await getDocument(database, productId, "project-doc"), undefined);
    assert.ok(await loadPersonalBlockDocument(database, productId, "owner-a", personal.document.id));
  });
});


test("personal document comments persist atomically with an independent revision", async () => {
  await withDatabase(async (database, productId) => {
    const created = await createPersonalBlockDocument(database, productId, "owner-a", {
      title: "Commentaires",
      blocks: [createBlock("paragraph", { id: "p-1", text: "Texte à commenter." })]
    });
    const loaded = await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id);
    const thread = createAnnotationThread(loaded.document, {
      blockId: "p-1", start: 0, end: 5, body: "Préciser.", authorId: "owner-a", id: "thread-1"
    });
    const added = await addPersonalDocumentAnnotation(database, productId, "owner-a", created.document.id, thread, {
      expectedDocumentRevision: loaded.revision, expectedAnnotationRevision: loaded.annotationRevision
    });
    assert.equal(added.annotationRevision, 1);
    assert.equal((await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id)).annotations.length, 1);
    const replied = await replyToPersonalDocumentAnnotation(database, productId, "owner-a", created.document.id, "thread-1", {
      body: "Je précise.", authorId: "owner-b", id: "reply-1"
    }, { expectedDocumentRevision: 0, expectedAnnotationRevision: 1 });
    assert.equal(replied.annotations[0].replies.length, 1);
    const resolved = await setPersonalDocumentAnnotationResolved(database, productId, "owner-a", created.document.id, "thread-1", true, {
      expectedDocumentRevision: 0, expectedAnnotationRevision: 2
    });
    assert.equal(resolved.annotations[0].status, "resolved");
    assert.equal((await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id)).revision, 0);
    await assert.rejects(addPersonalDocumentAnnotation(database, productId, "owner-a", created.document.id, {
      ...thread, id: "thread-2"
    }, { expectedDocumentRevision: 0, expectedAnnotationRevision: 0 }), /autre onglet/);
  });
});

test("legacy personal documents without annotation metadata remain readable and untouched", async () => {
  await withDatabase(async (database, productId) => {
    const created = await createPersonalBlockDocument(database, productId, "owner-a", { title: "Ancien document" });
    const record = await getDocument(database, productId, created.document.id);
    delete record.annotations;
    delete record.annotationRevision;
    await putDocument(database, productId, record);
    const loaded = await loadPersonalBlockDocument(database, productId, "owner-a", created.document.id);
    assert.deepEqual(loaded.annotations, []);
    assert.equal(loaded.annotationRevision, 0);
    const stored = await getDocument(database, productId, created.document.id);
    assert.equal(Object.hasOwn(stored, "annotations"), false);
    assert.equal(Object.hasOwn(stored, "annotationRevision"), false);
  });
});
