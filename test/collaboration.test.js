import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { productDatabaseName, openProductDatabase, closeProductDatabase } from "../src/storage/indexeddb.js";
import { openSharedDocument } from "../src/collaboration/shared-document.js";
import { createPeerSyncHub } from "../src/collaboration/peer-sync.js";

const testId = () => "test-" + globalThis.crypto.randomUUID();

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("La suppression de la base de test est bloquée."));
  });
}

async function withDatabase(run) {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try { await run(database); }
  finally {
    closeProductDatabase(database);
    await deleteDatabase(productDatabaseName(productId));
  }
}

class FakeDataChannel {
  constructor() {
    this.readyState = "connecting";
    this.binaryType = "arraybuffer";
    this.listeners = new Map();
    this.peer = null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatch(type, event) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener(event);
  }
  open() {
    if (this.readyState !== "connecting") return;
    this.readyState = "open";
    this.dispatch("open", {});
  }
  send(data) {
    if (this.readyState !== "open" || this.peer?.readyState !== "open") throw new Error("Canal fermé.");
    const copy = data instanceof Uint8Array ? data.slice() : data;
    queueMicrotask(() => this.peer?.dispatch("message", { data: copy }));
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.dispatch("close", {});
  }
}

function createChannelPair() {
  const left = new FakeDataChannel();
  const right = new FakeDataChannel();
  left.peer = right;
  right.peer = left;
  return {
    left, right,
    open() {
      left.readyState = "open";
      right.readyState = "open";
      left.dispatch("open", {});
      right.dispatch("open", {});
    }
  };
}

async function waitFor(predicate, message = "La synchronisation n'a pas convergé.") {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  throw new Error(message);
}

test("persists a shared document and restores it without changing unrelated stores", async () => {
  await withDatabase(async database => {
    const tx = database.transaction("projects", "readwrite");
    tx.objectStore("projects").add({ id: "project-a", title: "Projet conservé" });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const shared = await openSharedDocument({ database, projectId: "project-a", resourceId: "guide" });
    shared.text.insert(0, "Texte partagé et conservé.");
    shared.metadata.set("language", "fr");
    await shared.flush();
    await shared.close();

    const restored = await openSharedDocument({ database, projectId: "project-a", resourceId: "guide" });
    assert.equal(restored.text.toString(), "Texte partagé et conservé.");
    assert.equal(restored.metadata.get("language"), "fr");
    const readTx = database.transaction("projects", "readonly");
    const preserved = await new Promise((resolve, reject) => {
      const request = readTx.objectStore("projects").get("project-a");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    assert.equal(preserved.title, "Projet conservé");
    await restored.close();
  });
});

test("partitions persisted updates by both project and resource", async () => {
  await withDatabase(async database => {
    const first = await openSharedDocument({ database, projectId: "project-a", resourceId: "document-a" });
    const second = await openSharedDocument({ database, projectId: "project-a", resourceId: "document-b" });
    const third = await openSharedDocument({ database, projectId: "project-b", resourceId: "document-a" });
    first.text.insert(0, "A");
    second.text.insert(0, "B");
    third.text.insert(0, "C");
    await Promise.all([first.flush(), second.flush(), third.flush()]);
    await Promise.all([first.close(), second.close(), third.close()]);

    const restoredA = await openSharedDocument({ database, projectId: "project-a", resourceId: "document-a" });
    const restoredB = await openSharedDocument({ database, projectId: "project-a", resourceId: "document-b" });
    const restoredC = await openSharedDocument({ database, projectId: "project-b", resourceId: "document-a" });
    assert.equal(restoredA.text.toString(), "A");
    assert.equal(restoredB.text.toString(), "B");
    assert.equal(restoredC.text.toString(), "C");
    await Promise.all([restoredA.close(), restoredB.close(), restoredC.close()]);
  });
});

test("rejects malformed project and resource identifiers", async () => {
  await withDatabase(async database => {
    await assert.rejects(() => openSharedDocument({ database, projectId: "", resourceId: "guide" }), /identifiant de projet/);
    await assert.rejects(() => openSharedDocument({ database, projectId: "project-a", resourceId: "../guide" }), /Identifiant de ressource/);
  });
});

test("synchronizes concurrent edits bidirectionally and tolerates duplicate updates", async () => {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const authorizeAll = async () => ({ allowed: true, permissions: ["read", "write"] });
  const leftHub = createPeerSyncHub({ doc: leftDoc, localPermissions: ["read", "write"], authorizePeer: authorizeAll });
  const rightHub = createPeerSyncHub({ doc: rightDoc, localPermissions: ["read", "write"], authorizePeer: authorizeAll });
  const channels = createChannelPair();
  try {
    await leftHub.attachDataChannel("right", channels.left);
    await rightHub.attachDataChannel("left", channels.right);
    channels.open();
    leftDoc.getText("content").insert(0, "alpha");
    rightDoc.getText("content").insert(0, "beta");
    await waitFor(() => {
      const left = leftDoc.getText("content").toString();
      const right = rightDoc.getText("content").toString();
      return left === right && left.includes("alpha") && left.includes("beta");
    });
    const converged = leftDoc.getText("content").toString();
    const duplicate = Y.encodeStateAsUpdate(rightDoc);
    Y.applyUpdate(leftDoc, duplicate);
    Y.applyUpdate(leftDoc, duplicate);
    assert.equal(leftDoc.getText("content").toString(), converged);

    rightDoc.getText("content").insert(rightDoc.getText("content").length, "!");
    await waitFor(() => leftDoc.getText("content").toString() === rightDoc.getText("content").toString());
    assert.equal(leftDoc.getText("content").toString(), converged + "!");
  } finally {
    leftHub.close();
    rightHub.close();
    leftDoc.destroy();
    rightDoc.destroy();
  }
});

test("synchronizes an existing offline document when a peer channel opens", async () => {
  const source = new Y.Doc();
  const target = new Y.Doc();
  source.getText("content").insert(0, "Déjà présent avant la connexion.");
  source.getText("content").insert(0, "Édition locale de la seconde réplique.");
  const authorizeAll = async () => ({ allowed: true, permissions: ["read", "write"] });
  const sourceHub = createPeerSyncHub({ doc: source, localPermissions: ["read", "write"], authorizePeer: authorizeAll });
  const targetHub = createPeerSyncHub({ doc: target, localPermissions: ["read", "write"], authorizePeer: authorizeAll });
  const channels = createChannelPair();
  try {
    await sourceHub.attachDataChannel("target", channels.left);
    await targetHub.attachDataChannel("source", channels.right);
    channels.open();
    await waitFor(() => {
      const left = source.getText("content").toString();
      const right = target.getText("content").toString();
      return left === right && left.includes("Déjà présent") && left.includes("seconde réplique");
    });
    assert.equal(target.getText("content").toString(), source.getText("content").toString());
  } finally {
    sourceHub.close();
    targetHub.close();
    source.destroy();
    target.destroy();
  }
});


test("denies writes from a read-only peer and supports explicit revocation", async () => {
  const owner = new Y.Doc();
  const member = new Y.Doc();
  owner.getText("content").insert(0, "Contenu du projet.");
  const errors = [];
  const ownerHub = createPeerSyncHub({
    doc: owner,
    localPermissions: ["read", "write"],
    authorizePeer: async () => ({ allowed: true, permissions: ["read"] }),
    onError: error => errors.push(error)
  });
  const memberHub = createPeerSyncHub({
    doc: member,
    localPermissions: ["read", "write"],
    authorizePeer: async () => ({ allowed: true, permissions: ["read", "write"] })
  });
  const channels = createChannelPair();
  try {
    await ownerHub.attachDataChannel("member", channels.left);
    await memberHub.attachDataChannel("owner", channels.right);
    channels.open();
    await waitFor(() => member.getText("content").toString() === "Contenu du projet.");

    const malicious = new Y.Doc();
    malicious.getText("content").insert(0, "écriture non autorisée");
    const update = Y.encodeStateAsUpdate(malicious);
    const frame = new Uint8Array(update.byteLength + 2);
    frame[0] = 1;
    frame[1] = 2;
    frame.set(update, 2);
    channels.right.send(frame);
    await waitFor(() => channels.left.readyState === "closed");
    assert.equal(owner.getText("content").toString(), "Contenu du projet.");
    assert.ok(errors.some(error => /droit d'écriture/.test(error.message)));
    malicious.destroy();
  } finally {
    ownerHub.close();
    memberHub.close();
    owner.destroy();
    member.destroy();
  }
});

test("revokes an authorized peer by closing its data channel", async () => {
  const doc = new Y.Doc();
  const authorizeAll = async () => ({ allowed: true, permissions: ["read", "write"] });
  const hub = createPeerSyncHub({ doc, localPermissions: ["read", "write"], authorizePeer: authorizeAll });
  const channels = createChannelPair();
  try {
    await hub.attachDataChannel("peer", channels.left);
    channels.open();
    assert.deepEqual(hub.peerIds, ["peer"]);
    assert.equal(hub.revokePeer("peer"), true);
    assert.equal(channels.left.readyState, "closed");
    assert.deepEqual(hub.peerIds, []);
    assert.equal(hub.revokePeer("peer"), false);
  } finally {
    hub.close();
    doc.destroy();
  }
});

test("requires an explicit local permission set and peer authorization callback", () => {
  const doc = new Y.Doc();
  try {
    assert.throws(() => createPeerSyncHub({ doc }), /localPermissions/);
    assert.throws(() => createPeerSyncHub({ doc, localPermissions: ["read"] }), /authorizePeer est obligatoire/);
    assert.throws(() => createPeerSyncHub({
      doc, localPermissions: ["admin"], authorizePeer: async () => ({ allowed: true, permissions: ["read"] })
    }), /permissions distinctes/);
  } finally {
    doc.destroy();
  }
});
