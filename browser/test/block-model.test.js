import test from "node:test";
import assert from "node:assert/strict";
import {
  createBlock, createBlockDocument, assertBlockDocument, applyBlockTransaction,
  serializeBlockDocument, parseMarkdown, createBlockTextAnchor, resolveBlockTextAnchor
} from "../src/documents/block-model.js";

const ids = (() => { let n = 0; return () => "block-" + (++n); })();

test("block documents preserve stable IDs and reject duplicate identities", () => {
  const document = createBlockDocument({
    id: "doc-1",
    blocks: [createBlock("paragraph", { id: "p-1", text: "Bonjour" })]
  });
  assert.equal(document.blocks[0].id, "p-1");
  assert.throws(() => assertBlockDocument({
    ...document, blocks: [...document.blocks, { ...document.blocks[0] }]
  }), /dupliqué/);
});

test("block transactions are atomic, revision checked and cannot change block identity", () => {
  const initial = createBlockDocument({
    id: "doc-1",
    blocks: [createBlock("paragraph", { id: "p-1", text: "Avant" })]
  });
  const updated = applyBlockTransaction(initial, {
    expectedRevision: 0,
    operations: [
      { type: "update", blockId: "p-1", patch: { text: "Après" } },
      { type: "insert", index: 1, block: createBlock("heading", { id: "h-1", text: "Titre", attrs: { level: 2 } }) }
    ]
  });
  assert.equal(updated.revision, 1);
  assert.deepEqual(updated.blocks.map(block => block.id), ["p-1", "h-1"]);
  assert.equal(initial.blocks[0].text, "Avant");
  assert.throws(() => applyBlockTransaction(updated, { expectedRevision: 0, operations: [{ type: "delete", blockId: "p-1" }] }), /périmée/);
  assert.throws(() => applyBlockTransaction(updated, { expectedRevision: 1, operations: [{ type: "update", blockId: "p-1", patch: { id: "other" } }] }), /identité/);
  assert.equal(updated.blocks.length, 2);
});

test("move and delete operations retain the IDs of surviving blocks", () => {
  const initial = createBlockDocument({
    id: "doc-2",
    blocks: [
      createBlock("paragraph", { id: "a", text: "A" }),
      createBlock("paragraph", { id: "b", text: "B" }),
      createBlock("paragraph", { id: "c", text: "C" })
    ]
  });
  const moved = applyBlockTransaction(initial, {
    expectedRevision: 0,
    operations: [{ type: "move", blockId: "c", index: 0 }]
  });
  const deleted = applyBlockTransaction(moved, {
    expectedRevision: 1,
    operations: [{ type: "delete", blockId: "b" }]
  });
  assert.deepEqual(deleted.blocks.map(block => block.id), ["c", "a"]);
});

test("Markdown round-trip supports headings, paragraphs, lists, quotes, code, dividers and tables", () => {
  const source = [
    "# Titre",
    "",
    "Un paragraphe",
    "sur deux lignes.",
    "",
    "- premier",
    "- deuxième",
    "",
    "> une citation",
    "> seconde ligne",
    "",
    "```js",
    "const x = 1;",
    "```",
    "",
    "| Nom | Valeur |",
    "| --- | --- |",
    "| A\\|B | 42 |",
    "",
    "---"
  ].join("\n");
  const parsed = parseMarkdown(source, { id: "doc-md", idFactory: ids });
  const serialized = serializeBlockDocument(parsed);
  const reparsed = parseMarkdown(serialized, { id: "doc-md-2", idFactory: ids });
  assert.deepEqual(
    reparsed.blocks.map(({ type, text, attrs, rows }) => ({ type, text, attrs, rows })),
    parsed.blocks.map(({ type, text, attrs, rows }) => ({ type, text, attrs, rows }))
  );
});

test("comment anchors follow stable block identity and recover shifted quotes", () => {
  const initial = createBlockDocument({
    id: "doc-3",
    blocks: [createBlock("paragraph", { id: "p-1", text: "Avant texte ciblé après" })]
  });
  const anchor = createBlockTextAnchor("p-1", initial.blocks[0].text, 6, 18);
  const updated = applyBlockTransaction(initial, {
    expectedRevision: 0,
    operations: [{ type: "update", blockId: "p-1", patch: { text: "Préambule. Avant texte ciblé après" } }]
  });
  assert.deepEqual(resolveBlockTextAnchor(updated, anchor), {
    status: "resolved", blockId: "p-1", start: 17, end: 29, exact: false
  });
  const removed = applyBlockTransaction(updated, {
    expectedRevision: 1,
    operations: [{ type: "delete", blockId: "p-1" }]
  });
  assert.deepEqual(resolveBlockTextAnchor(removed, anchor), { status: "orphaned", reason: "block-deleted" });
});

test("tables reject ragged rows and unsupported document versions", () => {
  assert.equal(createBlock("table", { id: "default-table" }).rows.length, 2);
  assert.throws(() => createBlockDocument({
    id: "doc-bad",
    blocks: [{ id: "table-1", type: "table", attrs: {}, rows: [["A", "B"], ["C"]] }]
  }), /même largeur/);
  assert.throws(() => assertBlockDocument({ schema: "paillasse/blocks", version: 99, id: "x", title: "", revision: 0, blocks: [] }), /non pris en charge/);
});
