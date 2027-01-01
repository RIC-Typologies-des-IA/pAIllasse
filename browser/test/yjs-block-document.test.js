import * as Y from "yjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createBlock, createBlockDocument } from "../src/documents/block-model.js";
import { createYjsBlockDocumentAdapter } from "../src/documents/yjs-adapter.js";

function fixture() {
  return createBlockDocument({
    id: "shared-doc-1",
    title: "Document collaboratif",
    blocks: [
      createBlock("paragraph", { id: "p-1", text: "Bonjour" }),
      createBlock("table", { id: "t-1", rows: [["Nom", "Valeur"], ["Alice", "1"]] })
    ]
  });
}

test("Yjs adapter initializes and restores the pAIllasse block model", () => {
  const doc = new Y.Doc();
  const adapter = createYjsBlockDocumentAdapter(doc);
  const initial = fixture();
  const restored = adapter.initialize(initial);
  assert.equal(restored.id, initial.id);
  assert.equal(restored.title, initial.title);
  assert.deepEqual(restored.blocks, initial.blocks);
  assert.equal(restored.revision, 0);
  assert.deepEqual(adapter.initialize(initial), restored);
  assert.throws(() => adapter.initialize({ ...initial, id: "another-document" }), /autre document/);
});

test("concurrent text insertions and block insertions converge across replicas", () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const left = createYjsBlockDocumentAdapter(leftDoc);
  const right = createYjsBlockDocumentAdapter(rightDoc);
  left.initialize(fixture());
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  const leftStateVector = Y.encodeStateVector(leftDoc);
  const rightStateVector = Y.encodeStateVector(rightDoc);

  left.updateBlockText("p-1", 7, 0, " A");
  right.updateBlockText("p-1", 7, 0, " B");
  left.insertBlock(createBlock("heading", { id: "h-left", text: "Gauche", attrs: { level: 2 } }), 1);
  right.insertBlock(createBlock("quote", { id: "q-right", text: "Droite" }), 1);

  const leftUpdate = Y.encodeStateAsUpdate(leftDoc, rightStateVector);
  const rightUpdate = Y.encodeStateAsUpdate(rightDoc, leftStateVector);
  Y.applyUpdate(leftDoc, rightUpdate);
  Y.applyUpdate(rightDoc, leftUpdate);
  const leftSnapshot = left.snapshot();
  const rightSnapshot = right.snapshot();
  assert.deepEqual(leftSnapshot, rightSnapshot);
  assert.match(leftSnapshot.blocks.find(block => block.id === "p-1").text, /A/);
  assert.match(leftSnapshot.blocks.find(block => block.id === "p-1").text, /B/);
  const ids = leftSnapshot.blocks.map(block => block.id);
  assert.ok(ids.includes("h-left"));
  assert.ok(ids.includes("q-right"));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(leftSnapshot.revision, 4);
});

test("granular title, attribute, table-cell, move and delete operations retain document invariants", () => {
  const doc = new Y.Doc();
  const adapter = createYjsBlockDocumentAdapter(doc);
  adapter.initialize(fixture());
  adapter.setTitle("Titre modifié");
  adapter.setBlockAttribute("p-1", "language", "fr");
  adapter.updateTableCell("t-1", 1, 1, "2");
  adapter.moveBlock("t-1", 0);
  let snapshot = adapter.snapshot();
  assert.equal(snapshot.title, "Titre modifié");
  assert.equal(snapshot.blocks[0].id, "t-1");
  assert.equal(snapshot.blocks[0].rows[1][1], "2");
  assert.equal(snapshot.blocks[1].attrs.language, "fr");
  adapter.deleteBlock("p-1");
  snapshot = adapter.snapshot();
  assert.deepEqual(snapshot.blocks.map(block => block.id), ["t-1"]);
  assert.throws(() => adapter.deleteBlock("missing"), /introuvable/);
});

test("minimal text replacements preserve concurrent insertions at different positions", () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const initial = createBlockDocument({
    id: "text-concurrency",
    blocks: [createBlock("paragraph", { id: "p-1", text: "Alpha Beta" })]
  });
  const left = createYjsBlockDocumentAdapter(leftDoc);
  const right = createYjsBlockDocumentAdapter(rightDoc);
  left.initialize(initial);
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  let leftUpdate;
  let rightUpdate;
  leftDoc.on("update", update => { leftUpdate = update; });
  rightDoc.on("update", update => { rightUpdate = update; });
  left.replaceBlockText("p-1", "Alpha A Beta");
  right.replaceBlockText("p-1", "Alpha Beta B");
  const leftLocalUpdate = leftUpdate;
  const rightLocalUpdate = rightUpdate;
  Y.applyUpdate(leftDoc, rightLocalUpdate);
  Y.applyUpdate(rightDoc, leftLocalUpdate);
  const leftText = left.snapshot().blocks[0].text;
  assert.equal(leftText, right.snapshot().blocks[0].text);
  assert.match(leftText, /A/);
  assert.match(leftText, /B/);
});

test("remote changes notify observers with a validated block snapshot", () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const left = createYjsBlockDocumentAdapter(leftDoc);
  const right = createYjsBlockDocumentAdapter(rightDoc);
  left.initialize(fixture());
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  const observed = [];
  const localObserved = [];
  right.observe(snapshot => observed.push(snapshot));
  left.observe((snapshot, info) => localObserved.push({ snapshot, info }));
  left.setTitle("Modification locale");
  assert.equal(localObserved.at(-1).info.local, true);
  left.setTitle("Mis à jour à distance");
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  assert.equal(observed.at(-1).title, "Mis à jour à distance");
});


test("collaborative table rows and columns remain rectangular and converge", () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const left = createYjsBlockDocumentAdapter(leftDoc);
  const right = createYjsBlockDocumentAdapter(rightDoc);
  left.initialize(fixture());
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  // Concurrent row and column insertion must still yield a rectangular table.
  left.insertTableRow("t-1", 2, ["Bob", "3"]);
  right.insertTableColumn("t-1", 2, ["", ""]);
  Y.applyUpdate(leftDoc, Y.encodeStateAsUpdate(rightDoc));
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  left.updateTableCell("t-1", 2, 2, "à revoir");
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));

  let table = right.snapshot().blocks.find(block => block.id === "t-1");
  assert.deepEqual(table.rows, [["Nom", "Valeur", ""], ["Alice", "1", ""], ["Bob", "3", "à revoir"]]);
  right.deleteTableRow("t-1", 1);
  right.deleteTableColumn("t-1", 1);
  Y.applyUpdate(leftDoc, Y.encodeStateAsUpdate(rightDoc));
  const leftTable = left.snapshot().blocks.find(block => block.id === "t-1");
  const rightTable = right.snapshot().blocks.find(block => block.id === "t-1");
  assert.deepEqual(leftTable, rightTable);
  assert.deepEqual(leftTable.rows, [["Nom", ""], ["Bob", "à revoir"]]);
  assert.throws(() => left.deleteTableRow("t-1", 0), /deux lignes/);
  left.deleteTableColumn("t-1", 0);
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  assert.deepEqual(left.snapshot().blocks.find(block => block.id === "t-1").rows, [[""], ["à revoir"]]);
  assert.deepEqual(left.snapshot().blocks.find(block => block.id === "t-1"),
    right.snapshot().blocks.find(block => block.id === "t-1"));
  assert.throws(() => left.deleteTableColumn("t-1", 0), /une colonne/);
});


test("migrates persisted version-1 table rows without losing content", () => {
  const legacyDoc = new Y.Doc();
  const meta = legacyDoc.getMap("paillasse.block-document.meta.v1");
  meta.set("schema", "paillasse/yjs-block-document");
  meta.set("version", 1);
  meta.set("documentId", "legacy-table-document");
  meta.set("title", "Ancien tableau");
  const order = legacyDoc.getArray("paillasse.block-document.order.v1");
  order.insert(0, ["legacy-table"]);
  const blocks = legacyDoc.getMap("paillasse.block-document.blocks.v1");
  const record = new Y.Map();
  record.set("id", "legacy-table");
  record.set("type", "table");
  record.set("attrs", new Y.Map());
  const legacyCell = value => {
    const cell = new Y.Text();
    if (value) cell.insert(0, value);
    return cell;
  };
  const legacyRow = values => {
    const row = new Y.Array();
    row.insert(0, values.map(legacyCell));
    return row;
  };
  const rows = new Y.Array();
  rows.insert(0, [legacyRow(["Nom", "Valeur"]), legacyRow(["Alice", "1"])]);
  record.set("rows", rows);
  blocks.set("legacy-table", record);

  const adapter = createYjsBlockDocumentAdapter(legacyDoc);
  const migrated = adapter.snapshot();
  assert.equal(meta.get("version"), 2);
  assert.deepEqual(migrated.blocks[0].rows, [["Nom", "Valeur"], ["Alice", "1"]]);
  adapter.updateTableCell("legacy-table", 1, 1, "2");
  assert.deepEqual(adapter.snapshot().blocks[0].rows, [["Nom", "Valeur"], ["Alice", "2"]]);

  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(legacyDoc));
  const restored = createYjsBlockDocumentAdapter(replica).snapshot();
  assert.deepEqual(restored, adapter.snapshot());
});
