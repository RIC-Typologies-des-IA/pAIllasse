import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  DATABASE_VERSION, openPaillasseDatabase, getProject, addOperation,
  listOperations, deleteProject, addConversation, listConversations,
  addConversationMessage, listConversationMessages, deleteConversation
} from "../src/storage/indexeddb.js";

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}

test("upgrades an existing v1 database additively and preserves all existing records", async () => {
  const name = "paillasse-upgrade-" + crypto.randomUUID();
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    const projects = db.createObjectStore("projects", { keyPath: ["productId", "id"] });
    projects.createIndex("byProduct", "productId");
    const turns = db.createObjectStore("turns", { keyPath: ["productId", "id"] });
    turns.createIndex("byProduct", "productId");
    turns.createIndex("byProductProject", ["productId", "projectId"]);
    const settings = db.createObjectStore("settings", { keyPath: ["productId", "key"] });
    settings.createIndex("byProduct", "productId");
    settings.createIndex("byProductProject", ["productId", "projectId"]);
    db.createObjectStore("migrationMarkers", { keyPath: "id" });
  };
  const oldDb = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = oldDb.transaction(["projects", "turns", "settings"], "readwrite");
  tx.objectStore("projects").put({ productId: "org.ric.test", id: "p1", title: "Existing project" });
  tx.objectStore("turns").put({ productId: "org.ric.test", id: "t1", projectId: "p1", payload: "old turn" });
  tx.objectStore("settings").put({ productId: "org.ric.test", key: "setting", value: { preserved: true } });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  oldDb.close();

  const upgraded = await openPaillasseDatabase({ name });
  try {
    assert.equal(DATABASE_VERSION, 4);
    assert.equal(upgraded.version, 4);
    assert.ok(upgraded.objectStoreNames.contains("operations"));
    assert.ok(upgraded.objectStoreNames.contains("conversations"));
    assert.ok(upgraded.objectStoreNames.contains("messages"));
    assert.ok(upgraded.objectStoreNames.contains("documents"));
    assert.equal((await getProject(upgraded, "org.ric.test", "p1")).title, "Existing project");
    const read = upgraded.transaction(["turns", "settings"], "readonly");
    const turnRequest = read.objectStore("turns").get(["org.ric.test", "t1"]);
    const settingRequest = read.objectStore("settings").get(["org.ric.test", "setting"]);
    const [turn, setting] = await Promise.all([
      new Promise((resolve, reject) => { turnRequest.onsuccess = () => resolve(turnRequest.result); turnRequest.onerror = () => reject(turnRequest.error); }),
      new Promise((resolve, reject) => { settingRequest.onsuccess = () => resolve(settingRequest.result); settingRequest.onerror = () => reject(settingRequest.error); })
    ]);
    assert.equal(turn.payload, "old turn");
    assert.deepEqual(setting.value, { preserved: true });
  } finally {
    upgraded.close();
    await deleteDatabase(name);
  }
});

test("keeps operation journals isolated by product and project and removes them with the project", async () => {
  const name = "paillasse-ops-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try {
    await addOperation(db, "org.ric.a", { opId: "op-1", projectId: "p1", type: "test", payload: 1 });
    await addOperation(db, "org.ric.a", { opId: "op-2", projectId: "p2", type: "test", payload: 2 });
    await addOperation(db, "org.ric.b", { opId: "op-1", projectId: "p1", type: "test", payload: 3 });
    assert.deepEqual((await listOperations(db, "org.ric.a", "p1")).map(x => x.payload), [1]);
    assert.deepEqual((await listOperations(db, "org.ric.b", "p1")).map(x => x.payload), [3]);
    await assert.rejects(() => addOperation(db, "org.ric.a", { opId: "op-1", projectId: "p1", type: "test", payload: 9 }));
    await deleteProject(db, "org.ric.a", "p1");
    assert.deepEqual(await listOperations(db, "org.ric.a", "p1"), []);
    assert.deepEqual((await listOperations(db, "org.ric.a", "p2")).map(x => x.payload), [2]);
  } finally {
    db.close();
    await deleteDatabase(name);
  }
});

test("persists private conversations and messages and deletes their project data coherently", async () => {
  const name = "paillasse-conversations-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try {
    await addConversation(db, "org.ric.chat", {
      id: "chat-1", scope: "personal", visibility: "private", projectId: null,
      ownerId: "local-user", title: "Discussion", createdAt: "2026-12-24T10:00:00.000Z",
      updatedAt: "2026-12-24T10:00:00.000Z"
    });
    await addConversationMessage(db, "org.ric.chat", {
      id: "message-1", conversationId: "chat-1", role: "user", content: "Bonjour",
      createdAt: "2026-12-24T10:01:00.000Z"
    });
    await addConversation(db, "org.ric.chat", {
      id: "project-chat", scope: "project", visibility: "project", projectId: "project-a",
      ownerId: "local-user", title: "Projet", createdAt: "2026-12-24T10:00:00.000Z",
      updatedAt: "2026-12-24T10:00:00.000Z"
    });
    await addConversationMessage(db, "org.ric.chat", {
      id: "project-message", conversationId: "project-chat", role: "user", content: "Message de projet",
      createdAt: "2026-12-24T10:02:00.000Z"
    });
    assert.equal((await listConversations(db, "org.ric.chat")).length, 2);
    assert.equal((await listConversationMessages(db, "org.ric.chat", "chat-1"))[0].content, "Bonjour");
    await deleteConversation(db, "org.ric.chat", "chat-1");
    assert.equal((await listConversations(db, "org.ric.chat")).length, 1);
    assert.deepEqual(await listConversationMessages(db, "org.ric.chat", "chat-1"), []);
    await deleteProject(db, "org.ric.chat", "project-a");
    assert.deepEqual(await listConversations(db, "org.ric.chat"), []);
    assert.deepEqual(await listConversationMessages(db, "org.ric.chat", "project-chat"), []);
  } finally {
    db.close();
    await deleteDatabase(name);
  }
});

test("upgrades the existing v2 operation journal to v3 without losing signed records", async () => {
  const name = "paillasse-v2-upgrade-" + crypto.randomUUID();
  const request = indexedDB.open(name, 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    const projects = db.createObjectStore("projects", { keyPath: ["productId", "id"] });
    projects.createIndex("byProduct", "productId");
    const turns = db.createObjectStore("turns", { keyPath: ["productId", "id"] });
    turns.createIndex("byProduct", "productId");
    turns.createIndex("byProductProject", ["productId", "projectId"]);
    const settings = db.createObjectStore("settings", { keyPath: ["productId", "key"] });
    settings.createIndex("byProduct", "productId");
    settings.createIndex("byProductProject", ["productId", "projectId"]);
    const operations = db.createObjectStore("operations", { keyPath: ["productId", "opId"] });
    operations.createIndex("byProduct", "productId");
    operations.createIndex("byProductProject", ["productId", "projectId"]);
    operations.createIndex("byProductType", ["productId", "type"]);
    db.createObjectStore("migrationMarkers", { keyPath: "id" });
  };
  const oldDb = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = oldDb.transaction("operations", "readwrite");
  tx.objectStore("operations").put({
    productId: "org.ric.test", opId: "grant-1", projectId: "project-a",
    type: "access.grant", record: { grantId: "grant-1", signature: "signed" }
  });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  oldDb.close();

  const upgraded = await openPaillasseDatabase({ name });
  try {
    assert.equal(upgraded.version, 4);
    const operations = await listOperations(upgraded, "org.ric.test", "project-a");
    assert.equal(operations.length, 1);
    assert.equal(operations[0].record.signature, "signed");
  } finally {
    upgraded.close();
    await deleteDatabase(name);
  }
});

test("upgrades v3 conversations and messages to v4 without rewriting their contents", async () => {
  const name = "paillasse-v3-upgrade-" + crypto.randomUUID();
  const request = indexedDB.open(name, 3);
  request.onupgradeneeded = () => {
    const db = request.result;
    const projects = db.createObjectStore("projects", { keyPath: ["productId", "id"] });
    projects.createIndex("byProduct", "productId");
    const turns = db.createObjectStore("turns", { keyPath: ["productId", "id"] });
    turns.createIndex("byProduct", "productId");
    turns.createIndex("byProductProject", ["productId", "projectId"]);
    const settings = db.createObjectStore("settings", { keyPath: ["productId", "key"] });
    settings.createIndex("byProduct", "productId");
    settings.createIndex("byProductProject", ["productId", "projectId"]);
    const operations = db.createObjectStore("operations", { keyPath: ["productId", "opId"] });
    operations.createIndex("byProduct", "productId");
    operations.createIndex("byProductProject", ["productId", "projectId"]);
    operations.createIndex("byProductType", ["productId", "type"]);
    const conversations = db.createObjectStore("conversations", { keyPath: ["productId", "id"] });
    conversations.createIndex("byProduct", "productId");
    conversations.createIndex("byProductProject", ["productId", "projectId"]);
    conversations.createIndex("byProductScope", ["productId", "scope"]);
    const messages = db.createObjectStore("messages", { keyPath: ["productId", "id"] });
    messages.createIndex("byProductConversation", ["productId", "conversationId"]);
    messages.createIndex("byProductCreatedAt", ["productId", "createdAt"]);
    db.createObjectStore("migrationMarkers", { keyPath: "id" });
  };
  const oldDb = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = oldDb.transaction(["conversations", "messages"], "readwrite");
  tx.objectStore("conversations").put({
    productId: "org.ric.test", id: "chat-1", scope: "personal", visibility: "private",
    ownerId: "owner", projectId: null, title: "Conversation conservée",
    createdAt: "2026-12-24T10:00:00.000Z", updatedAt: "2026-12-24T10:01:00.000Z"
  });
  tx.objectStore("messages").put({
    productId: "org.ric.test", id: "message-1", conversationId: "chat-1",
    role: "user", content: "Contenu conservé", createdAt: "2026-12-24T10:01:00.000Z"
  });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  oldDb.close();

  const upgraded = await openPaillasseDatabase({ name });
  try {
    assert.equal(upgraded.version, 4);
    assert.ok(upgraded.objectStoreNames.contains("documents"));
    const conversation = await new Promise((resolve, reject) => {
      const request = upgraded.transaction("conversations", "readonly").objectStore("conversations").get(["org.ric.test", "chat-1"]);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const message = await new Promise((resolve, reject) => {
      const request = upgraded.transaction("messages", "readonly").objectStore("messages").get(["org.ric.test", "message-1"]);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    assert.equal(conversation.title, "Conversation conservée");
    assert.equal(message.content, "Contenu conservé");
  } finally {
    upgraded.close();
    await deleteDatabase(name);
  }
});
