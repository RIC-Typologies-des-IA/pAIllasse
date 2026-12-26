import test from "node:test";
import assert from "node:assert/strict";
import { createBlock, createBlockDocument, applyBlockTransaction } from "../src/documents/block-model.js";
import {
  createAnnotationThread, resolveAnnotationAnchor, addAnnotationReply, setAnnotationResolved
} from "../src/documents/annotations.js";

function fixture() {
  return createBlockDocument({
    id: "doc-comments",
    blocks: [createBlock("paragraph", { id: "p-1", text: "Un passage à commenter dans le document." })]
  });
}

test("a comment targets a stable block and text range, then follows shifted text", () => {
  const document = fixture();
  const thread = createAnnotationThread(document, {
    blockId: "p-1", start: 3, end: 22, body: "Préciser cette idée.", authorId: "owner-a",
    id: "thread-1", timestamp: "2026-12-26T10:00:00.000Z"
  });
  assert.equal(thread.anchor.quote, "passage à commenter");
  assert.deepEqual(resolveAnnotationAnchor(document, thread), {
    status: "resolved", blockId: "p-1", start: 3, end: 22, exact: true
  });
  const updated = applyBlockTransaction(document, {
    expectedRevision: 0,
    operations: [{ type: "update", blockId: "p-1", patch: { text: "Préambule. " + document.blocks[0].text } }]
  });
  assert.equal(resolveAnnotationAnchor(updated, thread).status, "resolved");
  assert.equal(resolveAnnotationAnchor(updated, thread).start, 14);
});

test("comments become explicitly orphaned when their block is deleted", () => {
  const document = fixture();
  const thread = createAnnotationThread(document, {
    blockId: "p-1", start: 3, end: 10, body: "À revoir", authorId: "owner-a", id: "thread-2"
  });
  const deleted = applyBlockTransaction(document, {
    expectedRevision: 0, operations: [{ type: "delete", blockId: "p-1" }]
  });
  assert.deepEqual(resolveAnnotationAnchor(deleted, thread), { status: "orphaned", reason: "block-deleted" });
});

test("comment threads support replies and resolution without mutating prior values", () => {
  const thread = createAnnotationThread(fixture(), {
    blockId: "p-1", start: 3, end: 10, body: "À revoir", authorId: "owner-a", id: "thread-3"
  });
  const replied = addAnnotationReply(thread, {
    body: "Je m'en occupe.", authorId: "owner-b", id: "reply-1", timestamp: "2026-12-26T10:01:00.000Z"
  });
  assert.equal(thread.replies.length, 0);
  assert.equal(replied.replies.length, 1);
  const resolved = setAnnotationResolved(replied, true, "2026-12-26T10:02:00.000Z");
  assert.equal(resolved.status, "resolved");
  assert.throws(() => addAnnotationReply(resolved, { body: "Encore", authorId: "owner-a" }), /rouvert/);
  assert.equal(setAnnotationResolved(resolved, false).status, "open");
});

test("invalid empty selections, table targets and malformed threads are rejected", () => {
  const document = fixture();
  assert.throws(() => createAnnotationThread(document, {
    blockId: "p-1", start: 3, end: 3, body: "Commentaire", authorId: "owner-a"
  }), /Sélectionnez/);
  const tableDocument = createBlockDocument({
    id: "table-doc", blocks: [createBlock("table", { id: "t-1" })]
  });
  assert.throws(() => createAnnotationThread(tableDocument, {
    blockId: "t-1", start: 0, end: 1, body: "Commentaire", authorId: "owner-a"
  }), /bloc textuel/);
});


test("ambiguous repeated quotes are never attached to an arbitrary occurrence", () => {
  const document = createBlockDocument({
    id: "doc-ambiguous",
    blocks: [createBlock("paragraph", { id: "p-1", text: "passage unique" })]
  });
  const thread = createAnnotationThread(document, {
    blockId: "p-1", start: 0, end: 7, body: "À discuter", authorId: "owner-a", id: "thread-ambiguous"
  });
  const repeated = createBlockDocument({
    id: "doc-ambiguous",
    blocks: [createBlock("paragraph", { id: "p-1", text: "passage puis passage" })]
  });
  const ambiguousThread = {
    ...thread,
    anchor: { ...thread.anchor, start: 0, end: 7, prefix: "", suffix: "" }
  };
  assert.deepEqual(resolveAnnotationAnchor(repeated, ambiguousThread), { status: "ambiguous" });
  const removed = createBlockDocument({
    id: "doc-ambiguous",
    blocks: [createBlock("paragraph", { id: "p-1", text: "contenu entièrement différent" })]
  });
  assert.equal(resolveAnnotationAnchor(removed, thread).status, "orphaned");
});
