import test from "node:test";
import assert from "node:assert/strict";
import { createBlockDocument } from "../src/documents/block-model.js";
import {
  createProjectCatalogDocument,
  createProjectCatalogEntry,
  listProjectCatalogEntries,
  renameProjectCatalogEntry,
  archiveProjectCatalogEntry,
  createProjectCatalogCollection,
  listProjectCatalogCollections,
  moveProjectCatalogEntry
} from "../src/documents/project-catalog.js";
import { createYjsBlockDocumentAdapter } from "../src/documents/yjs-adapter.js";
import * as Y from "yjs";

test("creates a catalog with the historical main-document resource", () => {
  const catalog = createProjectCatalogDocument({
    projectId: "project-a", projectTitle: "Atelier", mainResourceId: "main-document"
  });
  const entries = listProjectCatalogEntries(catalog);
  assert.equal(catalog.id, "project-a:project-catalog");
  assert.deepEqual(entries.map(({ resourceId, title }) => ({ resourceId, title })), [
    { resourceId: "main-document", title: "Atelier" }
  ]);
});

test("adds, renames and archives stable catalog entries without deleting document resources", () => {
  const catalog = createProjectCatalogDocument({
    projectId: "project-b", projectTitle: "Projet B"
  });
  const doc = new Y.Doc();
  const adapter = createYjsBlockDocumentAdapter(doc);
  adapter.initialize(catalog);
  const entry = createProjectCatalogEntry({ resourceId: "doc-123", title: "Première version" });
  adapter.insertBlock(entry);
  assert.equal(listProjectCatalogEntries(adapter.snapshot()).length, 2);
  renameProjectCatalogEntry(adapter, entry.id, "Version révisée");
  assert.equal(listProjectCatalogEntries(adapter.snapshot()).find(item => item.resourceId === "doc-123").title, "Version révisée");
  archiveProjectCatalogEntry(adapter, entry.id);
  assert.deepEqual(listProjectCatalogEntries(adapter.snapshot()).map(item => item.resourceId), ["main-document"]);
  assert.ok(adapter.snapshot().blocks.some(block => block.id === entry.id));
  assert.throws(() => createProjectCatalogEntry({ resourceId: "../private", title: "Invalid" }), /Identifiant/);
  assert.throws(() => createProjectCatalogEntry({ resourceId: "doc-456", title: " " }), /titre/);
  doc.destroy();
});

test("catalog listing rejects malformed documents rather than guessing entries", () => {
  const malformed = createBlockDocument({ id: "catalog", blocks: [] });
  assert.deepEqual(listProjectCatalogEntries(malformed), []);
  assert.throws(() => listProjectCatalogEntries({ ...malformed, blocks: "not-an-array" }), /blocks/);
});


test("catalog rejects duplicate resource IDs and unknown entry states", () => {
  const catalog = createProjectCatalogDocument({
    projectId: "project-c", projectTitle: "Projet C"
  });
  const first = createProjectCatalogEntry({ resourceId: "doc-duplicate", title: "Document 1" });
  const second = { ...createProjectCatalogEntry({ resourceId: "doc-duplicate", title: "Document 2" }), id: "catalog-entry-duplicate-copy" };
  const duplicate = { ...catalog, blocks: [...catalog.blocks, first, second] };
  assert.throws(() => listProjectCatalogEntries(duplicate), /plusieurs fois/);
  const invalidState = {
    ...catalog,
    blocks: catalog.blocks.map(block => ({
      ...block, attrs: { ...block.attrs, documentStatus: "pending" }
    }))
  };
  assert.throws(() => listProjectCatalogEntries(invalidState), /État/);
  assert.notEqual(first.id, second.id);
});


test("project catalog entries converge across two Yjs replicas", () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const left = createYjsBlockDocumentAdapter(leftDoc);
  const right = createYjsBlockDocumentAdapter(rightDoc);
  left.initialize(createProjectCatalogDocument({
    projectId: "project-shared", projectTitle: "Projet partagé"
  }));
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  const entry = createProjectCatalogEntry({ resourceId: "doc-shared", title: "Document partagé" });
  left.insertBlock(entry);
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  assert.deepEqual(listProjectCatalogEntries(right.snapshot()), listProjectCatalogEntries(left.snapshot()));

  renameProjectCatalogEntry(right, entry.id, "Document renommé");
  Y.applyUpdate(leftDoc, Y.encodeStateAsUpdate(rightDoc));
  assert.equal(listProjectCatalogEntries(left.snapshot()).find(item => item.resourceId === "doc-shared").title, "Document renommé");

  archiveProjectCatalogEntry(left, entry.id);
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  assert.deepEqual(listProjectCatalogEntries(left.snapshot()), listProjectCatalogEntries(right.snapshot()));
  assert.ok(!listProjectCatalogEntries(right.snapshot()).some(item => item.resourceId === "doc-shared"));
  leftDoc.destroy();
  rightDoc.destroy();
});


test("shared collections organize catalog entries and converge between replicas", () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const left = createYjsBlockDocumentAdapter(leftDoc);
  const right = createYjsBlockDocumentAdapter(rightDoc);
  left.initialize(createProjectCatalogDocument({
    projectId: "project-collections", projectTitle: "Projet collections"
  }));
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  const collection = createProjectCatalogCollection({
    collectionId: "research", title: "Recherche"
  });
  const entry = createProjectCatalogEntry({
    resourceId: "doc-research", title: "État de l'art"
  });
  left.insertBlock(collection);
  left.insertBlock(entry);
  moveProjectCatalogEntry(left, entry.id, collection.attrs.collectionId);
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  assert.deepEqual(listProjectCatalogCollections(right.snapshot()), [
    { id: collection.id, collectionId: "research", title: "Recherche", createdAt: collection.attrs.createdAt }
  ]);
  assert.equal(listProjectCatalogEntries(right.snapshot()).find(item => item.resourceId === "doc-research").collectionId, "research");

  assert.throws(() => moveProjectCatalogEntry(right, entry.id, "missing"), /collection cible/);
  assert.throws(() => moveProjectCatalogEntry(right, "missing-entry", null), /entrée documentaire est introuvable/);
  moveProjectCatalogEntry(right, entry.id, null);
  Y.applyUpdate(leftDoc, Y.encodeStateAsUpdate(rightDoc));
  assert.equal(listProjectCatalogEntries(left.snapshot()).find(item => item.resourceId === "doc-research").collectionId, null);

  assert.throws(() => listProjectCatalogEntries({
    ...left.snapshot(),
    blocks: left.snapshot().blocks.map(block => block.id === entry.id
      ? { ...block, attrs: { ...block.attrs, collectionId: "missing" } } : block)
  }), /collection absente/);
  leftDoc.destroy();
  rightDoc.destroy();
});

test("collection identifiers and titles are validated at creation", () => {
  assert.throws(() => createProjectCatalogCollection({ collectionId: "../bad", title: "Recherche" }), /Identifiant/);
  assert.throws(() => createProjectCatalogCollection({ collectionId: "valid", title: " " }), /nom de la collection/);
});
