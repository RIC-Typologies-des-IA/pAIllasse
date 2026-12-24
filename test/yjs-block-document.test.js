import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { createBlock, createBlockDocument } from "../src/documents/block-model.js";
import { seedYjsBlockDocument, openYjsBlockDocument } from "../src/documents/yjs-block-document.js";

function fixture() {
  return createBlockDocument({
    id: "shared-doc",
    title: "Document partagé",
    blocks: [
      createBlock("heading", { id: "heading-1", text: "Titre", attrs: { level: 1 } }),
      createBlock("paragraph", { id: "paragraph-1", text: "Texte commun" }),
      createBlock("table", { id: "table-1", rows: [["Nom", "Valeur"], ["A", "1"]] })
    ]
  });
}

test("Yjs block adapter seeds and reads a namespaced document without using legacy content", () => {
  const doc = new Y.Doc();
  seedYjsBlockDocument(doc, fixture());
  doc.getText("content").insert(0, "legacy");
  const adapter = openYjsBlockDocument({ doc });
  const { document } = adapter.readSnapshot();
  assert.equal(document.id, "shared-doc");
  assert.deepEqual(document.blocks.map(block => block.id), ["heading-1", "paragraph-1", "table-1"]);
  assert.equal(document.blocks[1].text, "Texte commun");
  assert.deepEqual(document.blocks[2].rows, [["Nom", "Valeur"], ["A", "1"]]);
  assert.equal(doc.getText("content").toString(), "legacy");
  adapter.close();
  doc.destroy();
});

test("Yjs structural transactions validate before mutation and preserve block IDs", () => {
  const doc = new Y.Doc();
  seedYjsBlockDocument(doc, fixture());
  const adapter = openYjsBlockDocument({ doc });
  const read = adapter.readSnapshot();
  const updated = adapter.transact({
    expectedStateVector: read.stateVector,
    operations: [
      { type: "move", blockId: "table-1", index: 1 },
      { type: "update", blockId: "paragraph-1", patch: { text: "Texte actualisé" } }
    ]
  });
  assert.deepEqual(updated.blocks.map(block => block.id), ["heading-1", "table-1", "paragraph-1"]);
  assert.equal(updated.blocks[2].text, "Texte actualisé");
  const stale = read.stateVector;
  assert.throws(() => adapter.transact({
    expectedStateVector: stale,
    operations: [{ type: "delete", blockId: "heading-1" }]
  }), /changé depuis sa lecture/);
  assert.equal(adapter.readSnapshot().document.blocks.length, 3);
  adapter.close();
  doc.destroy();
});

test("two Yjs replicas converge on concurrent text insertions and retain the block anchor", () => {
  const left = new Y.Doc();
  seedYjsBlockDocument(left, fixture());
  const right = new Y.Doc();
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
  const leftAdapter = openYjsBlockDocument({ doc: left });
  const rightAdapter = openYjsBlockDocument({ doc: right });

  leftAdapter.textForBlock("paragraph-1").insert(12, " A");
  rightAdapter.textForBlock("paragraph-1").insert(12, " B");
  Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left));

  const leftSnapshot = leftAdapter.readSnapshot().document;
  const rightSnapshot = rightAdapter.readSnapshot().document;
  assert.deepEqual(leftSnapshot, rightSnapshot);
  assert.equal(leftSnapshot.blocks.find(block => block.id === "paragraph-1").id, "paragraph-1");

  leftAdapter.close();
  rightAdapter.close();
  left.destroy();
  right.destroy();
});

test("Yjs block adapter refuses implicit initialization and reports deleted blocks", () => {
  const empty = new Y.Doc();
  assert.throws(() => openYjsBlockDocument({ doc: empty }), /pas été initialisé/);
  seedYjsBlockDocument(empty, fixture());
  assert.throws(() => seedYjsBlockDocument(empty, fixture()), /déjà des données/);
  const adapter = openYjsBlockDocument({ doc: empty });
  const read = adapter.readSnapshot();
  adapter.transact({
    expectedStateVector: read.stateVector,
    operations: [{ type: "delete", blockId: "paragraph-1" }]
  });
  assert.throws(() => adapter.textForBlock("paragraph-1"), /introuvable/);
  adapter.close();
  empty.destroy();
});

test("Yjs adapter replaces table cells without mutating legacy content", () => {
  const doc = new Y.Doc();
  seedYjsBlockDocument(doc, fixture());
  const adapter = openYjsBlockDocument({ doc });
  const read = adapter.readSnapshot();
  const updated = adapter.transact({
    expectedStateVector: read.stateVector,
    operations: [{
      type: "update",
      blockId: "table-1",
      patch: { rows: [["Nom", "Valeur"], ["B", "2"]] }
    }]
  });
  assert.deepEqual(updated.blocks.find(block => block.id === "table-1").rows, [
    ["Nom", "Valeur"], ["B", "2"]
  ]);
  adapter.close();
  doc.destroy();
});

test("concurrent block moves converge to a duplicate-free projection", () => {
  const left = new Y.Doc();
  seedYjsBlockDocument(left, fixture());
  const right = new Y.Doc();
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
  const leftAdapter = openYjsBlockDocument({ doc: left });
  const rightAdapter = openYjsBlockDocument({ doc: right });
  const leftRead = leftAdapter.readSnapshot();
  const rightRead = rightAdapter.readSnapshot();

  leftAdapter.transact({
    expectedStateVector: leftRead.stateVector,
    operations: [{ type: "move", blockId: "table-1", index: 0 }]
  });
  rightAdapter.transact({
    expectedStateVector: rightRead.stateVector,
    operations: [{ type: "move", blockId: "table-1", index: 1 }]
  });
  Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left));

  const leftDocument = leftAdapter.readSnapshot().document;
  const rightDocument = rightAdapter.readSnapshot().document;
  assert.deepEqual(leftDocument, rightDocument);
  assert.equal(new Set(leftDocument.blocks.map(block => block.id)).size, leftDocument.blocks.length);
  assert.equal(leftDocument.blocks.filter(block => block.id === "table-1").length, 1);

  leftAdapter.close();
  rightAdapter.close();
  left.destroy();
  right.destroy();
});
