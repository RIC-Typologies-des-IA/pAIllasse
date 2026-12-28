import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import { createBlock, createBlockDocument } from "../src/documents/block-model.js";
import { openCollaborativeBlockDocumentSession } from "../src/documents/collaborative-session.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

async function withDatabase(run) {
  const name = "collaborative-block-session-" + crypto.randomUUID();
  const productId = "org.ric.collaborative-block-session";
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

const initialDocument = () => createBlockDocument({
  id: "shared-guide",
  title: "Guide partagé",
  blocks: [createBlock("paragraph", { id: "p-1", text: "Un passage à commenter." })]
});
const localOwner = { allowed: true, roleId: "owner", permissions: ["read", "write"] };
const authorizePeer = async () => ({ allowed: true, roleId: "editor", permissions: ["read", "write"] });

test("composes Yjs blocks, shared comments and append-only persistence", async () => {
  await withDatabase(async (database, productId) => {
    const session = await openCollaborativeBlockDocumentSession({
      database, productId, projectId: "project-a", resourceId: "guide",
      verifiedLocalAccess: localOwner, authorizePeer, initialDocument: initialDocument()
    });
    session.blocks.setTitle("Guide révisé");
    session.blocks.updateBlockText("p-1", 0, 0, "Préambule. ");
    session.comments.createComment({
      blockId: "p-1", start: 14, end: 21, body: "Clarifier ce passage.", authorId: "owner-a", id: "thread-1"
    });
    await session.flush();
    assert.equal(session.blocks.snapshot().title, "Guide révisé");
    assert.equal(session.comments.listComments().length, 1);
    await Promise.all([session.close(), session.close()]);
    assert.throws(() => session.blocks.setTitle("après fermeture"), /session documentaire collaborative est fermée/);
    assert.throws(() => session.comments.listComments(), /session documentaire collaborative est fermée/);

    const restored = await openCollaborativeBlockDocumentSession({
      database, productId, projectId: "project-a", resourceId: "guide",
      verifiedLocalAccess: { allowed: true, roleId: "reader", permissions: ["read"] },
      authorizePeer
    });
    assert.equal(restored.blocks.snapshot().title, "Guide révisé");
    assert.equal(restored.blocks.snapshot().blocks[0].text, "Préambule. Un passage à commenter.");
    assert.equal(restored.comments.listComments()[0].body, "Clarifier ce passage.");
    assert.equal(restored.comments.resolveCommentAnchor("thread-1").status, "resolved");
    assert.equal(typeof restored.blocks.setTitle, "undefined");
    assert.equal(typeof restored.comments.createComment, "undefined");
    await restored.close();
  });
});

test("rejects unverified local access and missing remote authorization policy", async () => {
  await withDatabase(async (database, productId) => {
    const input = {
      database, productId, projectId: "project-a", resourceId: "guide",
      verifiedLocalAccess: { allowed: true, permissions: ["write"] }, authorizePeer
    };
    await assert.rejects(openCollaborativeBlockDocumentSession(input), /permission read/);
    await assert.rejects(openCollaborativeBlockDocumentSession({
      ...input, verifiedLocalAccess: localOwner, authorizePeer: undefined
    }), /authorizePeer/);
  });
});

test("read-only participants cannot initialize a shared document", async () => {
  await withDatabase(async (database, productId) => {
    await assert.rejects(openCollaborativeBlockDocumentSession({
      database, productId, projectId: "project-a", resourceId: "guide",
      verifiedLocalAccess: { allowed: true, roleId: "reader", permissions: ["read"] },
      authorizePeer,
      initialDocument: initialDocument()
    }), /lecture seule/);
  });
});
