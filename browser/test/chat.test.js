import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import {
  createConversation, resolveConversationPolicy, assertConversationCreationAllowed,
  createConversationRecord, appendConversationMessage, listConversationMessages,
  listConversations, canReadConversation, canWriteConversation, updateConversationInference, updateConversationPrompt, PRODUCT_PROMPT_OVERRIDE
} from "../src/chat/conversations.js";

const productId = "org.ric.chat";
const policy = {
  taskId: "conversation",
  allowedScopes: ["personal", "project"],
  allowedVisibilities: { personal: ["private"], project: ["private", "project"] }
};
const permissions = ["read", "write"];

async function withDatabase(run) {
  const name = "chat-test-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try { await run(db); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("validates per-conversation provider overrides without accepting credentials", () => {
  const conversation = createConversation({
    productId, ownerId: "alice", scope: "personal", visibility: "private",
    inferenceOverride: { kind: "provider", id: "local-provider", model: "model-a" }
  });
  assert.deepEqual(conversation.inferenceOverride, { kind: "provider", id: "local-provider", model: "model-a" });
  assert.equal(conversation.schemaVersion, 2);
  assert.equal(conversation.promptOverride, null);
  assert.equal(createConversation({
    productId, ownerId: "alice", scope: "personal", visibility: "private", promptOverride: "prompt-default"
  }).promptOverride, "prompt-default");
  assert.equal(createConversation({
    productId, ownerId: "alice", scope: "personal", visibility: "private", promptOverride: PRODUCT_PROMPT_OVERRIDE
  }).promptOverride, PRODUCT_PROMPT_OVERRIDE);
  assert.throws(() => createConversation({
    productId, ownerId: "alice", scope: "personal", visibility: "private", promptOverride: "bad prompt id"
  }), /Surcharge de prompt/);
  assert.throws(() => createConversation({
    productId, ownerId: "alice", scope: "personal", visibility: "private",
    inferenceOverride: { kind: "provider", id: "local-provider", model: "model-a", apiKey: "secret" }
  }), /Surcharge de moteur/);
});

test("personal conversations are private and cannot silently become project-shared", () => {
  assert.throws(() => createConversation({ productId, ownerId: "alice" }), /portée/);
  assert.throws(() => createConversation({ productId, ownerId: "alice", scope: "personal", visibility: "project" }), /personnelle est privée/);
  assert.throws(() => createConversation({ productId, ownerId: "alice", scope: "project", visibility: "project" }), /doit référencer un projet/);
});

test("project policy may narrow but never widen environment scope and visibility", () => {
  assert.deepEqual(resolveConversationPolicy(policy), policy);
  assert.deepEqual(resolveConversationPolicy(policy, {
    allowedScopes: ["project"], allowedVisibilities: { project: ["private"] }
  }), { taskId: "conversation", allowedScopes: ["project"], allowedVisibilities: { project: ["private"] } });
  assert.throws(() => resolveConversationPolicy(policy, { allowedScopes: ["personal", "project", "external"] }), /élargir les portées/);
  assert.throws(() => resolveConversationPolicy(policy, { allowedScopes: ["personal"], allowedVisibilities: { personal: ["private", "project"] } }), /élargir les visibilités/);
});

test("persists personal messages atomically and enforces owner-only visibility", async () => {
  await withDatabase(async db => {
    const conversation = await createConversationRecord(db, {
      id: "private-chat", productId, scope: "personal", visibility: "private"
    }, { actorId: "alice", policy });
    await appendConversationMessage(db, productId, {
      id: "message-1", conversationId: conversation.id, role: "user", content: "Bonjour",
      createdAt: "2026-12-24T10:00:00.000Z"
    }, { actorId: "alice" });
    await appendConversationMessage(db, productId, {
      id: "message-2", conversationId: conversation.id, role: "assistant", content: "Bonjour !", model: "model-a"
    }, { actorId: "alice" });
    assert.deepEqual((await listConversationMessages(db, productId, conversation.id, { actorId: "alice" })).map(m => m.role), ["user", "assistant"]);
    assert.equal((await listConversations(db, productId, { actorId: "alice" })).length, 1);
    assert.equal((await listConversations(db, productId, { actorId: "bob" })).length, 0);
    await assert.rejects(() => listConversationMessages(db, productId, conversation.id, { actorId: "bob" }), /droit de lecture/);
    await assert.rejects(() => appendConversationMessage(db, productId, { conversationId: conversation.id, role: "user", content: "intrusion" }, { actorId: "bob" }), /droit d'écriture/);
    assert.equal((await listConversations(db, productId, { actorId: "alice" }))[0].title, "Bonjour");
  });
});

test("stores per-conversation route overrides and restricts changes to writers", async () => {
  await withDatabase(async db => {
    const conversation = await createConversationRecord(db, {
      id: "route-chat", productId, scope: "personal", visibility: "private"
    }, { actorId: "alice", policy });
    const updated = await updateConversationInference(db, productId, conversation.id, {
      kind: "gateway", id: "shared-gateway", model: "model-b"
    }, { actorId: "alice" });
    assert.deepEqual(updated.inferenceOverride, { kind: "gateway", id: "shared-gateway", model: "model-b" });
    await assert.rejects(() => updateConversationInference(db, productId, conversation.id, null, { actorId: "bob" }), /droit de modifier/);
  });
});

test("stores per-conversation prompt selection and restricts changes to writers", async () => {
  await withDatabase(async db => {
    const conversation = await createConversationRecord(db, {
      id: "prompt-chat", productId, scope: "personal", visibility: "private",
      promptOverride: "prompt-initial"
    }, { actorId: "alice", policy });
    const updated = await updateConversationPrompt(db, productId, conversation.id, "prompt-alternate", { actorId: "alice" });
    assert.equal(updated.promptOverride, "prompt-alternate");
    const reset = await updateConversationPrompt(db, productId, conversation.id, PRODUCT_PROMPT_OVERRIDE, { actorId: "alice" });
    assert.equal(reset.promptOverride, PRODUCT_PROMPT_OVERRIDE);
    assert.equal(updated.schemaVersion, 2);
    assert.equal((await listConversations(db, productId, { actorId: "alice" }))[0].promptOverride, "prompt-alternate");
    await assert.rejects(() => updateConversationPrompt(db, productId, conversation.id, null, { actorId: "bob" }), /droit de modifier/);
  });
});

test("project-shared conversations require write to create and read to view", async () => {
  await withDatabase(async db => {
    await assert.rejects(() => createConversationRecord(db, {
      id: "shared-chat", productId, scope: "project", visibility: "project", projectId: "project-a"
    }, { actorId: "alice", policy, projectPermissions: ["read"] }), /permission write/);
    const conversation = await createConversationRecord(db, {
      id: "shared-chat", productId, scope: "project", visibility: "project", projectId: "project-a"
    }, { actorId: "alice", policy, projectPermissions: permissions });
    await appendConversationMessage(db, productId, { conversationId: conversation.id, role: "user", content: "Partageons ce fil." }, { actorId: "alice", projectPermissions: permissions });
    assert.equal((await listConversations(db, productId, { actorId: "bob", projectPermissionsById: { "project-a": ["read"] } })).length, 1);
    await assert.rejects(() => listConversationMessages(db, productId, conversation.id, { actorId: "bob", projectPermissions: ["write"] }), /droit de lecture/);
    assert.equal((await listConversationMessages(db, productId, conversation.id, { actorId: "bob", projectPermissions: ["read"] })).length, 1);
  });
});

test("project-wide visibility is permission-based rather than owner-based", () => {
  const conversation = createConversation({ id: "project-chat", productId, ownerId: "alice", scope: "project", visibility: "project", projectId: "project-a" });
  assert.equal(canReadConversation(conversation, { actorId: "bob", projectPermissions: ["read"] }), true);
  assert.equal(canWriteConversation(conversation, { actorId: "bob", projectPermissions: ["read"] }), false);
  assert.equal(canWriteConversation(conversation, { actorId: "bob", projectPermissions: permissions }), true);
  const privateProjectChat = createConversation({ id: "private-project", productId, ownerId: "alice", scope: "project", visibility: "private", projectId: "project-a" });
  assert.equal(canReadConversation(privateProjectChat, { actorId: "bob", projectPermissions: permissions }), false);
});
