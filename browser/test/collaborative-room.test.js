import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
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
    const rightPresence = [];
    const left = await openCollaborativeBlockDocumentRoom({
      database: leftDb, productId, projectId: "shared-project", resourceId: "guide",
      verifiedLocalAccess, signaling: leftSignal, authorizePeer, identityProofProvider,
      accessGrant: { grantId: "left-grant" }, initialDocument: initialDocument(),
      onPeerState: state => leftStates.push(state)
    });
    const right = await openCollaborativeBlockDocumentRoom({
      database: rightDb, productId, projectId: "shared-project", resourceId: "guide",
      verifiedLocalAccess, signaling: rightSignal, authorizePeer, identityProofProvider,
      accessGrant: { grantId: "right-grant" }, onPeerState: state => rightStates.push(state),
      onPeerPresence: state => rightPresence.push(state)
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
      assert.ok(leftStates.some(state => state.state === "datachannel-open" && state.capabilities?.includes("webrtc-ephemeral-text-presence-v1")));
      assert.ok(rightStates.some(state => state.state === "datachannel-open" && state.capabilities?.includes("webrtc-ephemeral-text-presence-v1")));
      const selection = left.blocks.createRelativeTextSelection("p-1", 0, 5);
      const revisionBeforePresence = left.blocks.snapshot().revision;
      assert.equal(left.publishPresence({
        kind: "text-selection", blockId: "p-1",
        start: Array.from(selection.start), end: Array.from(selection.end)
      }), 1, "la capacité de présence doit être négociée pour le pair");
      assert.equal(left.blocks.snapshot().revision, revisionBeforePresence, "la présence ne doit pas modifier le document persisté");
      await waitFor(() => rightPresence.some(state => state.presence?.kind === "text-selection"));
      const receivedSelection = rightPresence.find(state => state.presence?.kind === "text-selection").presence;
      assert.equal(right.blocks.resolveRelativeTextSelection(
        "p-1", Uint8Array.from(receivedSelection.start), Uint8Array.from(receivedSelection.end)
      ).quote, "Texte");
      left.blocks.updateBlockText("p-1", 0, 0, "Avant ");
      await waitFor(() => right.blocks.snapshot().blocks[0].text.startsWith("Avant "));
      const rebasedSelection = right.blocks.resolveRelativeTextSelection(
        "p-1", Uint8Array.from(receivedSelection.start), Uint8Array.from(receivedSelection.end)
      );
      assert.equal(rebasedSelection.quote, "Texte");
      assert.equal(rebasedSelection.start, 6);
      left.publishPresence(null);
      await waitFor(() => rightPresence.some(state => state.peerId === leftSignal.publicKey && state.presence === null));
      left.blocks.setTitle("Guide mis à jour en direct");
      await waitFor(() => right.blocks.snapshot().title === "Guide mis à jour en direct");
      left.comments.createComment({
        blockId: "p-1", start: 6, end: 11, body: "Commentaire synchronisé.", authorId: "owner-a", id: "shared-thread"
      });
      await waitFor(() => right.comments.listComments().some(thread => thread.id === "shared-thread"));
      assert.equal(right.comments.resolveCommentAnchor("shared-thread").quote, "Texte");
      assert.equal(right.comments.listComments()[0].body, "Commentaire synchronisé.");
      const caret = left.blocks.createRelativeTextSelection("p-1", 6, 6);
      left.publishPresence({
        kind: "text-selection", blockId: "p-1",
        start: Array.from(caret.start), end: Array.from(caret.end)
      });
      await waitFor(() => rightPresence.some(state =>
        state.presence?.start?.join(",") === Array.from(caret.start).join(",") &&
        state.presence?.end?.join(",") === Array.from(caret.end).join(",")));
      const receivedCaret = rightPresence.find(state =>
        state.presence?.start?.join(",") === Array.from(caret.start).join(",") &&
        state.presence?.end?.join(",") === Array.from(caret.end).join(",")).presence;
      const resolvedCaret = right.blocks.resolveRelativeTextSelection(
        "p-1", Uint8Array.from(receivedCaret.start), Uint8Array.from(receivedCaret.end)
      );
      assert.equal(resolvedCaret.start, resolvedCaret.end);
      left.blocks.updateBlockText("p-1", 6, 0, "X");
      await waitFor(() => right.blocks.snapshot().blocks[0].text.includes("Avant XTexte"));
      const movedCaret = right.blocks.resolveRelativeTextSelection(
        "p-1", Uint8Array.from(receivedCaret.start), Uint8Array.from(receivedCaret.end)
      );
      assert.equal(movedCaret.start, 7);
      assert.equal(right.comments.resolveCommentAnchor("shared-thread").quote, "Texte");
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
