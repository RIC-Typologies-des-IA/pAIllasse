import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import { loadProjectSnapshotManifest } from "../src/documents/snapshot-manifest.js";
import { createBlock, createBlockDocument } from "../src/documents/block-model.js";
import { openCollaborativeBlockDocumentRoom } from "../src/documents/collaborative-room.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

class FakeSignaling {
  constructor(publicKey) {
    this.publicKey = publicKey;
    this.listeners = new Set();
    this.peer = null;
    this.sessionId = "session-" + publicKey.slice(0, 4);
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async send(type, payload, { to = null } = {}) {
    const envelope = { type, payload, from: this.publicKey, to, sessionId: this.sessionId };
    queueMicrotask(() => {
      if (!this.peer || (to && to !== this.peer.publicKey)) return;
      for (const listener of [...this.peer.listeners]) void listener(envelope);
    });
    return "fake-event-id";
  }
}

class FakeDataChannel {
  constructor() {
    this.readyState = "connecting";
    this.listeners = new Map();
    this.peer = null;
    this.binaryType = "arraybuffer";
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatch(type, event) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener(event);
  }
  send(data) {
    if (this.readyState !== "open" || !this.peer || this.peer.readyState !== "open") {
      throw new Error("Fake data channel is not open.");
    }
    const payload = data instanceof Uint8Array ? data.slice() : data;
    queueMicrotask(() => this.peer.dispatch("message", { data: payload }));
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.dispatch("close", {});
  }
}

class FakePeerConnection {
  static instances = [];
  static pendingOfferChannel = null;
  constructor(configuration) {
    this.configuration = configuration;
    this.listeners = new Map();
    this.connectionState = "new";
    this.localDescription = null;
    this.remoteDescription = null;
    this.localChannel = null;
    FakePeerConnection.instances.push(this);
  }
  addEventListener(type, listener, options = {}) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    const wrapped = options.once ? event => {
      this.removeEventListener(type, wrapped);
      listener(event);
    } : listener;
    this.listeners.get(type).add(wrapped);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatch(type, event) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener(event);
  }
  createDataChannel(label, options) {
    this.localChannel = new FakeDataChannel();
    this.localChannel.label = label;
    this.localChannel.options = options;
    FakePeerConnection.pendingOfferChannel = this.localChannel;
    return this.localChannel;
  }
  async createOffer() { return { type: "offer", sdp: "fake-offer" }; }
  async createAnswer() { return { type: "answer", sdp: "fake-answer" }; }
  async setLocalDescription(description) {
    this.localDescription = description;
    if (description.type === "answer") {
      this.connectionState = "connected";
      queueMicrotask(() => this.dispatch("connectionstatechange", {}));
    }
  }
  async setRemoteDescription(description) {
    this.remoteDescription = description;
    if (description.type === "offer") {
      const remoteChannel = new FakeDataChannel();
      const offerChannel = FakePeerConnection.pendingOfferChannel;
      remoteChannel.peer = offerChannel;
      if (offerChannel) offerChannel.peer = remoteChannel;
      queueMicrotask(() => this.dispatch("datachannel", { channel: remoteChannel }));
      setTimeout(() => {
        if (!offerChannel || !remoteChannel.peer) return;
        offerChannel.readyState = "open";
        remoteChannel.readyState = "open";
        offerChannel.dispatch("open", {});
        remoteChannel.dispatch("open", {});
      }, 0);
    } else if (description.type === "answer") {
      this.connectionState = "connected";
      queueMicrotask(() => this.dispatch("connectionstatechange", {}));
    }
  }
  async addIceCandidate() {}
  close() {
    this.connectionState = "closed";
    this.localChannel?.close();
    this.dispatch("connectionstatechange", {});
  }
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error(message || "La salle collaborative n'a pas convergé.");
}

async function withDatabases(run) {
  const names = [crypto.randomUUID(), crypto.randomUUID()].map(id => "collaborative-room-" + id);
  const productId = "org.ric.collaborative-room-test";
  const databases = await Promise.all(names.map(name => openPaillasseDatabase({ name })));
  try { await run(databases, productId); }
  finally {
    for (let index = 0; index < databases.length; index++) {
      databases[index].close();
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(names[index]);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
      });
    }
  }
}

const proof = {
  identityPublicKey: { kty: "EC", crv: "P-256", x: "dGVzdA", y: "dGVzdA" },
  proof: { version: 1 }, signature: "test-signature"
};
const verifiedLocalAccess = { allowed: true, roleId: "owner", permissions: ["read", "write"] };
const authorizePeer = async ({ context }) => {
  assert.equal(context.source, "nostr-signaling");
  assert.ok(context.identityProof);
  assert.ok(context.accessGrant);
  return { allowed: true, roleId: "editor", permissions: ["read", "write"] };
};
const identityProofProvider = async () => proof;
const initialDocument = () => createBlockDocument({
  id: "shared-room-guide",
  title: "Guide de salle",
  blocks: [createBlock("paragraph", { id: "p-1", text: "Texte partagé." })]
});

test("negotiates authorized WebRTC peers and synchronizes blocks and comments end to end", async () => {
  await withDatabases(async ([leftDb, rightDb], productId) => {
    const previousRtc = globalThis.RTCPeerConnection;
    globalThis.RTCPeerConnection = FakePeerConnection;
    FakePeerConnection.instances = [];
    FakePeerConnection.pendingOfferChannel = null;
    const leftSignal = new FakeSignaling("1".repeat(64));
    const rightSignal = new FakeSignaling("2".repeat(64));
    leftSignal.peer = rightSignal;
    rightSignal.peer = leftSignal;
    const leftStates = [];
    const rightStates = [];
    const left = await openCollaborativeBlockDocumentRoom({
      database: leftDb, productId, projectId: "shared-project", resourceId: "guide",
      verifiedLocalAccess, signaling: leftSignal, authorizePeer, identityProofProvider,
      accessGrant: { grantId: "left-grant" }, initialDocument: initialDocument(),
      onPeerState: state => leftStates.push(state)
    });
    const right = await openCollaborativeBlockDocumentRoom({
      database: rightDb, productId, projectId: "shared-project", resourceId: "guide",
      verifiedLocalAccess, signaling: rightSignal, authorizePeer, identityProofProvider,
      accessGrant: { grantId: "right-grant" }, onPeerState: state => rightStates.push(state)
    });
    try {
      await waitFor(() => left.peerIds.length === 1 && right.peerIds.length === 1 &&
        left.connectedPeerIds.length === 1 && right.connectedPeerIds.length === 1);
      await waitFor(() => {
        try { return right.blocks.snapshot().id === "shared-room-guide"; }
        catch { return false; }
      });
      await waitFor(() => leftStates.some(state => state.state === "datachannel-open") &&
        rightStates.some(state => state.state === "datachannel-open"));
      assert.ok(leftStates.some(state => state.state === "authorized"));
      assert.ok(rightStates.some(state => state.state === "authorized"));
      left.blocks.setTitle("Guide mis à jour en direct");
      await waitFor(() => right.blocks.snapshot().title === "Guide mis à jour en direct");
      left.comments.createComment({
        blockId: "p-1", start: 0, end: 5, body: "Commentaire synchronisé.", authorId: "owner-a", id: "shared-thread"
      });
      await waitFor(() => right.comments.listComments().some(thread => thread.id === "shared-thread"));
      assert.equal(right.comments.resolveCommentAnchor("shared-thread").quote, "Texte");
      assert.equal(right.comments.listComments()[0].body, "Commentaire synchronisé.");
      const conflictingRevision = {
        projectId: "shared-project", resourceId: "guide", revisionId: "revision:concurrent",
        gatewayId: "gateway:machine:storage-a", machineId: "machine:" + "a".repeat(64),
        digest: "a".repeat(64)
      };
      left.registerSnapshotReference(conflictingRevision);
      right.registerSnapshotReference({
        ...conflictingRevision, gatewayId: "gateway:machine:storage-b",
        machineId: "machine:" + "b".repeat(64), digest: "b".repeat(64)
      });
      await waitFor(() => {
        try { left.listSnapshotReferences(); return false; }
        catch (error) { return /Conflit distribué/.test(error.message); }
      }, "Le conflit de références concurrentes n'a pas été propagé.");
      assert.throws(() => left.findSnapshotReference("revision:concurrent"), /Conflit distribué/);
      assert.throws(() => right.findSnapshotReference("revision:concurrent"), /Conflit distribué/);
      await Promise.all([left.flush(), right.flush()]);
      assert.equal(await left.closePeer(rightSignal.publicKey), true);
      await waitFor(() => left.peerIds.length === 0);
      assert.ok(leftStates.some(state => state.state === "closed"));
    } finally {
      await Promise.all([left.close(), right.close()]);
      if (previousRtc === undefined) delete globalThis.RTCPeerConnection;
      else globalThis.RTCPeerConnection = previousRtc;
    }
  });
});


test("collaborative room registers remote snapshot references in its project manifest", async () => {
  await withDatabases(async ([database], productId) => {
    const previousRtc = globalThis.RTCPeerConnection;
    globalThis.RTCPeerConnection = FakePeerConnection;
    const signaling = new FakeSignaling("3".repeat(64));
    let snapshot = null;
    const storage = {
      async putVersion(input) {
        snapshot = input.content.slice();
        assert.equal(input.projectId, "manifest-project");
        assert.equal(input.resourceId, "manifest-document");
        assert.equal(input.revisionId, "revision:one");
        return {
          projectId: input.projectId, resourceId: input.resourceId,
          revisionId: input.revisionId, digest: "a".repeat(64),
          byteLength: snapshot.byteLength,
          gatewayId: "gateway:machine:storage",
          machineId: "machine:" + "b".repeat(64)
        };
      },
      async getVersion(input) {
        assert.equal(input.revisionId, "revision:one");
        return snapshot;
      }
    };
    const room = await openCollaborativeBlockDocumentRoom({
      database, productId, projectId: "manifest-project", resourceId: "manifest-document",
      verifiedLocalAccess, signaling, authorizePeer, identityProofProvider,
      gatewayStorage: storage,
      initialDocument: initialDocument()
    });
    try {
      const reference = await room.publishRemoteSnapshot({
        revisionId: "revision:one", requestId: "snapshot-write-room-0001"
      });
      assert.equal(reference.gatewayId, "gateway:machine:storage");
      assert.equal(room.findSnapshotReference("revision:one").digest, "a".repeat(64));
      assert.equal(room.listSnapshotReferences().length, 1);
      const manifest = await loadProjectSnapshotManifest(
        database, productId, "manifest-project", "manifest-document"
      );
      assert.equal(manifest.references.length, 1);
      assert.equal(manifest.references[0].digest, "a".repeat(64));
      assert.equal(manifest.references[0].machineId, "machine:" + "b".repeat(64));
      await room.close();
      const restoredRoom = await openCollaborativeBlockDocumentRoom({
        database, productId, projectId: "manifest-project", resourceId: "manifest-document",
        verifiedLocalAccess, signaling: new FakeSignaling("4".repeat(64)),
        authorizePeer, identityProofProvider, gatewayStorage: storage,
        remoteSnapshotRevisionId: "revision:one",
        remoteSnapshotRequestId: "snapshot-read-room-0001",
        persistLocally: false
      });
      try {
        assert.equal(restoredRoom.blocks.snapshot().title, "Guide de salle");
      } finally { await restoredRoom.close(); }
    } finally {
      await room.close();
      if (previousRtc === undefined) delete globalThis.RTCPeerConnection;
      else globalThis.RTCPeerConnection = previousRtc;
    }
  });
});


test("read-only collaborators cannot publish snapshot references", async () => {
  await withDatabases(async ([database], productId) => {
    const previousRtc = globalThis.RTCPeerConnection;
    globalThis.RTCPeerConnection = FakePeerConnection;
    const room = await openCollaborativeBlockDocumentRoom({
      database, productId, projectId: "read-only-project", resourceId: "document",
      verifiedLocalAccess: { allowed: true, roleId: "viewer", permissions: ["read"] },
      signaling: new FakeSignaling("5".repeat(64)),
      authorizePeer, identityProofProvider
    });
    try {
      assert.throws(() => room.registerSnapshotReference({
        projectId: "read-only-project", resourceId: "document",
        revisionId: "revision:one", digest: "a".repeat(64)
      }), /permission write/);
    } finally {
      await room.close();
      if (previousRtc === undefined) delete globalThis.RTCPeerConnection;
      else globalThis.RTCPeerConnection = previousRtc;
    }
  });
});
