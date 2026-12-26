import * as Y from "yjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createBlock, createBlockDocument } from "../src/documents/block-model.js";
import { createYjsBlockDocumentAdapter } from "../src/documents/yjs-adapter.js";
import { createYjsAnnotationAdapter } from "../src/documents/yjs-annotations.js";

function fixture() {
  return createBlockDocument({
    id: "shared-comments-1",
    title: "Commentaires partagés",
    blocks: [createBlock("paragraph", { id: "p-1", text: "Un passage utile dans le document." })]
  });
}

function pair() {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const leftBlocks = createYjsBlockDocumentAdapter(leftDoc);
  const rightBlocks = createYjsBlockDocumentAdapter(rightDoc);
  leftBlocks.initialize(fixture());
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  return {
    leftDoc, rightDoc, leftBlocks, rightBlocks,
    leftComments: createYjsAnnotationAdapter(leftDoc, leftBlocks),
    rightComments: createYjsAnnotationAdapter(rightDoc, rightBlocks)
  };
}

function sync(leftDoc, rightDoc) {
  const leftState = Y.encodeStateVector(leftDoc);
  const rightState = Y.encodeStateVector(rightDoc);
  const leftUpdate = Y.encodeStateAsUpdate(leftDoc, rightState);
  const rightUpdate = Y.encodeStateAsUpdate(rightDoc, leftState);
  Y.applyUpdate(leftDoc, rightUpdate);
  Y.applyUpdate(rightDoc, leftUpdate);
}

test("relative comment anchors follow text inserted before and at selection boundaries", () => {
  const { leftBlocks, leftComments } = pair();
  const thread = leftComments.createComment({
    blockId: "p-1", start: 3, end: 10, body: "Préciser ce passage.", authorId: "alice", id: "thread-1"
  });
  assert.equal(thread.anchor.quote, "passage");
  leftBlocks.updateBlockText("p-1", 3, 0, "nouveau ");
  leftBlocks.updateBlockText("p-1", 18, 0, " ajouté");
  const resolved = leftComments.resolveCommentAnchor("thread-1");
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.quote, "passage");
  assert.equal(resolved.start, 11);
  assert.equal(resolved.exact, true);
});

test("shared comments, replies and resolution converge between two Yjs replicas", () => {
  const state = pair();
  const thread = state.leftComments.createComment({
    blockId: "p-1", start: 3, end: 10, body: "À discuter.", authorId: "alice", id: "thread-2"
  });
  sync(state.leftDoc, state.rightDoc);
  assert.equal(state.rightComments.listComments()[0].body, thread.body);
  state.leftComments.replyToComment("thread-2", {
    body: "Je suis d'accord.", authorId: "alice", replyId: "reply-a"
  });
  state.rightComments.replyToComment("thread-2", {
    body: "Je propose une reformulation.", authorId: "bob", replyId: "reply-b"
  });
  sync(state.leftDoc, state.rightDoc);
  const leftThread = state.leftComments.listComments()[0];
  const rightThread = state.rightComments.listComments()[0];
  assert.deepEqual(leftThread, rightThread);
  assert.equal(leftThread.replies.length, 2);
  state.rightComments.setCommentResolved("thread-2", true);
  sync(state.leftDoc, state.rightDoc);
  assert.equal(state.leftComments.listComments()[0].status, "resolved");
  assert.throws(() => state.leftComments.replyToComment("thread-2", {
    body: "Encore.", authorId: "alice", replyId: "reply-c"
  }), /rouvert/);
  state.leftComments.setCommentResolved("thread-2", false);
  assert.equal(state.leftComments.listComments()[0].status, "open");
});

test("comments remain visible but become orphaned when the target block is deleted", () => {
  const { leftBlocks, leftComments } = pair();
  leftComments.createComment({
    blockId: "p-1", start: 3, end: 10, body: "À conserver.", authorId: "alice", id: "thread-3"
  });
  leftBlocks.deleteBlock("p-1");
  assert.deepEqual(leftComments.resolveCommentAnchor("thread-3"), {
    status: "orphaned", reason: "block-deleted"
  });
  assert.equal(leftComments.listComments().length, 1);
});

test("Yjs comments reject invalid selections, non-text targets and replies to resolved threads", () => {
  const { leftBlocks, leftComments } = pair();
  assert.throws(() => leftComments.createComment({
    blockId: "p-1", start: 3, end: 3, body: "Vide", authorId: "alice"
  }), /Sélection textuelle/);
  assert.throws(() => leftComments.createComment({
    blockId: "missing", start: 0, end: 1, body: "Inconnu", authorId: "alice"
  }), /introuvable/);
  leftBlocks.insertBlock(createBlock("table", { id: "table-1" }));
  assert.throws(() => leftComments.createComment({
    blockId: "table-1", start: 0, end: 1, body: "Table", authorId: "alice"
  }), /blocs textuels/);
  leftComments.createComment({
    blockId: "p-1", start: 3, end: 10, body: "Résoudre.", authorId: "alice", id: "thread-4"
  });
  leftComments.setCommentResolved("thread-4", true);
  assert.throws(() => leftComments.replyToComment("thread-4", {
    body: "Réponse.", authorId: "alice"
  }), /rouvert/);
});


test("comment observers ignore document edits and receive local and remote thread changes", () => {
  const state = pair();
  const leftEvents = [];
  const rightEvents = [];
  state.leftComments.observe((threads, info) => leftEvents.push({ threads, info }));
  state.rightComments.observe((threads, info) => rightEvents.push({ threads, info }));
  state.leftBlocks.setTitle("Titre sans commentaire");
  assert.equal(leftEvents.length, 0);
  state.leftComments.createComment({
    blockId: "p-1", start: 3, end: 10, body: "Observer.", authorId: "alice", id: "thread-observer"
  });
  assert.equal(leftEvents.length, 1);
  assert.equal(leftEvents[0].info.local, true);
  sync(state.leftDoc, state.rightDoc);
  assert.equal(rightEvents.length, 1);
  assert.equal(rightEvents[0].info.local, false);
  assert.equal(rightEvents[0].threads[0].id, "thread-observer");
});
