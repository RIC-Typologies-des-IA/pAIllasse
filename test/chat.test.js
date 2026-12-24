import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openProductDatabase, closeProductDatabase } from "../src/storage/indexeddb.js";
import {
  createConversation, resolveConversationPolicy, assertConversationCreationAllowed, createConversationRecord,
  appendConversationMessage, listConversationMessages, listConversations,
  canReadConversation, canWriteConversation, updateConversationInference
} from "../src/chat/conversations.js";

const policy = { allowedScopes: ["personal", "project"], allowedVisibilities: { personal: ["private"], project: ["private", "project"] } };
const permissions = ["read", "write"];

test("validates per-conversation route overrides without accepting credentials", () => {
  const conversation = createConversation({
    productId: "lab", ownerId: "alice", scope: "personal", visibility: "private",
    inferenceOverride: { kind: "provider", id: "local-provider", model: "model-a" }
  });
  assert.deepEqual(conversation.inferenceOverride, { kind: "provider", id: "local-provider", model: "model-a" });
  assert.throws(() => createConversation({
    productId: "lab", ownerId: "alice", scope: "personal", visibility: "private",
    inferenceOverride: { kind: "provider", id: "local-provider", model: "model-a", apiKey: "secret" }
  }), /Surcharge de moteur/);
  assert.throws(() => createConversation({
    productId: "lab", ownerId: "alice", scope: "personal", visibility: "private",
    inferenceOverride: { kind: "unknown", id: "x", model: "m" }
  }), /Surcharge de moteur/);
});

test("requires explicit scope and visibility; personal conversations cannot silently become shared", () => {
  assert.throws(() => createConversation({ productId: "lab", ownerId: "alice" }), /portée/);
  assert.throws(() => createConversation({ productId: "lab", ownerId: "alice", scope: "personal", visibility: "project" }), /personnelle est privée/);
  assert.throws(() => createConversation({ productId: "lab", ownerId: "alice", scope: "project", visibility: "project" }), /doit référencer un projet/);
});

test("project policy inherits environment rules and can only narrow them", () => {
  const environmentPolicy = {
    taskId: "conversation",
    allowedScopes: ["personal", "project"],
    allowedVisibilities: { personal: ["private"], project: ["private", "project"] }
  };
  assert.deepEqual(resolveConversationPolicy(environmentPolicy), environmentPolicy);
  assert.deepEqual(resolveConversationPolicy(environmentPolicy, {
    allowedScopes: ["project"], allowedVisibilities: { project: ["private"] }
  }), {
    taskId: "conversation", allowedScopes: ["project"],
    allowedVisibilities: { project: ["private"] }
  });
  assert.throws(() => resolveConversationPolicy({
    taskId: "conversation", allowedScopes: ["personal"],
    allowedVisibilities: { personal: ["private"] }
  }, { allowedScopes: ["personal", "project"] }), /élargir les portées/);
  assert.throws(() => resolveConversationPolicy(environmentPolicy, {
    allowedScopes: ["personal"], allowedVisibilities: { personal: ["private", "project"] }
  }), /élargir les visibilités/);
  assert.throws(() => resolveConversationPolicy(environmentPolicy, { taskId: "other-task" }), /ne peut modifier que/);
});

test("environment policy can disable project chats or project-wide visibility", () => {
  const shared = createConversation({ id: "project-chat", productId: "lab", ownerId: "alice", scope: "project", visibility: "project", projectId: "project-a" });
  assert.throws(() => assertConversationCreationAllowed(shared, {
    policy: { allowedScopes: ["personal"], allowedVisibilities: { personal: ["private"] } }, projectPermissions: permissions
  }), /portée/);
  assert.throws(() => assertConversationCreationAllowed(shared, {
    policy: { allowedScopes: ["project"], allowedVisibilities: { project: ["private"] } }, projectPermissions: permissions
  }), /visibilité/);
  assert.throws(() => assertConversationCreationAllowed(shared, { policy, projectPermissions: ["read"] }), /permission write/);
});

test("project visibility is enforced by permissions, not by the conversation owner field", () => {
  const conversation = createConversation({ id: "project-chat", productId: "lab", ownerId: "alice", scope: "project", visibility: "project", projectId: "project-a" });
  assert.equal(canReadConversation(conversation, { actorId: "bob", projectPermissions: ["read"] }), true);
  assert.equal(canWriteConversation(conversation, { actorId: "bob", projectPermissions: ["read"] }), false);
  assert.equal(canWriteConversation(conversation, { actorId: "bob", projectPermissions: permissions }), true);
});

test("stores personal messages and enforces owner-only visibility", async () => {
  const database = await openProductDatabase({ productId: "chat-test" });
  try {
    const conversation = await createConversationRecord(database, {
      id: "private-chat", productId: "chat-test", scope: "personal", visibility: "private"
    }, { actorId: "alice", policy });
    await appendConversationMessage(database, { id: "message-1", conversationId: conversation.id, role: "user", content: "Bonjour", createdAt: "2026-12-24T10:00:00.000Z" }, { actorId: "alice" });
    await appendConversationMessage(database, { id: "message-2", conversationId: conversation.id, role: "assistant", content: "Bonjour !", model: "model-a", route: "provider:local" }, { actorId: "alice" });
    const messages = await listConversationMessages(database, conversation.id, { actorId: "alice" });
    assert.deepEqual(messages.map(message => message.role), ["user", "assistant"]);
    assert.equal((await listConversations(database, { actorId: "alice" })).length, 1);
    assert.equal((await listConversations(database, { actorId: "bob" })).length, 0);
    await assert.rejects(() => listConversationMessages(database, conversation.id, { actorId: "bob" }), /droit de lecture/);
    await assert.rejects(() => appendConversationMessage(database, { conversationId: conversation.id, role: "user", content: "intrusion" }, { actorId: "bob" }), /droit d'écriture/);
    assert.equal((await listConversations(database, { actorId: "alice" }))[0].title, "Bonjour");
  } finally { closeProductDatabase(database); }
});

test("stores per-conversation route overrides and restricts changes to writers", async () => {
  const database = await openProductDatabase({ productId: "chat-route-test" });
  try {
    const conversation = await createConversationRecord(database, {
      id: "route-chat", productId: "chat-route-test", scope: "personal", visibility: "private"
    }, { actorId: "alice", policy });
    const updated = await updateConversationInference(database, conversation.id, {
      kind: "gateway", id: "shared-gateway", model: "model-b"
    }, { actorId: "alice" });
    assert.deepEqual(updated.inferenceOverride, { kind: "gateway", id: "shared-gateway", model: "model-b" });
    await assert.rejects(() => updateConversationInference(database, conversation.id, null, { actorId: "bob" }), /droit de modifier/);
    const listed = await listConversations(database, { actorId: "alice" });
    assert.deepEqual(listed[0].inferenceOverride, { kind: "gateway", id: "shared-gateway", model: "model-b" });
  } finally { closeProductDatabase(database); }
});

test("project-shared conversations are visible and writable only with granted permissions", async () => {
  const database = await openProductDatabase({ productId: "shared-chat-test" });
  try {
    await assert.rejects(() => createConversationRecord(database, {
      id: "shared-chat", productId: "shared-chat-test", scope: "project", visibility: "project", projectId: "project-a"
    }, { actorId: "alice", policy, projectPermissions: ["read"] }), /permission write/);
    const conversation = await createConversationRecord(database, {
      id: "shared-chat", productId: "shared-chat-test", scope: "project", visibility: "project", projectId: "project-a"
    }, { actorId: "alice", policy, projectPermissions: permissions });
    await appendConversationMessage(database, { conversationId: conversation.id, role: "user", content: "Partageons ce fil." }, { actorId: "alice", projectPermissions: permissions });
    assert.equal((await listConversations(database, { actorId: "bob", projectPermissionsById: { "project-a": ["read"] } })).length, 1);
    await assert.rejects(() => listConversationMessages(database, conversation.id, { actorId: "bob", projectPermissions: ["write"] }), /droit de lecture/);
    assert.equal((await listConversationMessages(database, conversation.id, { actorId: "bob", projectPermissions: ["read"] })).length, 1);
  } finally { closeProductDatabase(database); }
});

test("a private conversation inside a project remains private to its owner", () => {
  const conversation = createConversation({ id: "project-private", productId: "lab", ownerId: "alice", scope: "project", visibility: "private", projectId: "project-a" });
  assert.equal(canReadConversation(conversation, { actorId: "alice" }), true);
  assert.equal(canReadConversation(conversation, { actorId: "bob", projectPermissions: permissions }), false);
});
