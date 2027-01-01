import test from "node:test";
import assert from "node:assert/strict";
import { createWebRtcMesh } from "../src/collaboration/webrtc-mesh.js";
import { WEBRTC_PRESENTATION_CAPABILITY } from "../src/collaboration/protocol.js";

class FakeSignaling {
  constructor(publicKey) {
    this.publicKey = publicKey;
    this.listeners = new Set();
    this.peer = null;
    this.sessionId = "session-" + publicKey.slice(0, 4);
    this.sent = [];
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async send(type, payload, { to = null } = {}) {
    const envelope = { type, payload, from: this.publicKey, to, sessionId: this.sessionId };
    this.sent.push(envelope);
    queueMicrotask(() => {
      if (!this.peer) return;
      if (to && to !== this.peer.publicKey) return;
      for (const listener of [...this.peer.listeners]) void listener(envelope);
    });
    return "fake-event-id";
  }
}

class FakeDataChannel {
  constructor() {
    this.readyState = "connecting";
    this.listeners = new Map();
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  send(data) { this.lastSent = data; }
  dispatch(type, event) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener(event);
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.dispatch("close", {});
  }
}

class FakePeerConnection {
  static instances = [];
  static emitDataChannel = true;
  constructor(configuration) {
    this.configuration = configuration;
    this.listeners = new Map();
    this.connectionState = "new";
    this.localDescription = null;
    this.remoteDescription = null;
    this.candidates = [];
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
    const channel = new FakeDataChannel();
    channel.label = label;
    channel.options = options;
    this.localChannels ||= [];
    this.localChannels.push(channel);
    this.localChannel = channel;
    return channel;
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
    if (description.type === "offer" && FakePeerConnection.emitDataChannel) {
      const offerer = FakePeerConnection.instances.find(pc => pc.localDescription?.type === "offer");
      const labels = offerer?.localChannels?.map(channel => channel.label) || ["paillasse-sync-v1"];
      for (const label of labels) {
        const channel = new FakeDataChannel(); channel.label = label;
        queueMicrotask(() => this.dispatch("datachannel", { channel }));
      }
    } else if (description.type === "answer") {
      this.connectionState = "connected";
      queueMicrotask(() => this.dispatch("connectionstatechange", {}));
    }
  }
  async addIceCandidate(candidate) { this.candidates.push(candidate); }
  close() {
    this.connectionState = "closed";
    this.dispatch("connectionstatechange", {});
  }
}

async function waitFor(predicate, message = "La négociation WebRTC n'a pas abouti.") {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error(message);
}

function createPair() {
  const left = new FakeSignaling("1".repeat(64));
  const right = new FakeSignaling("2".repeat(64));
  left.peer = right;
  right.peer = left;
  return [left, right];
}

const allowPeer = async () => ({ allowed: true, permissions: ["read", "write"] });

test("uses a deterministic offerer and negotiates one DataChannel per authorized peer", async () => {
  FakePeerConnection.instances = [];
  const [leftSignal, rightSignal] = createPair();
  const leftChannels = [];
  const rightChannels = [];
  const left = createWebRtcMesh({
    signaling: leftSignal, authorizePeer: allowPeer,
    RTCPeerConnectionImpl: FakePeerConnection,
    onDataChannel: async value => leftChannels.push(value)
  });
  const right = createWebRtcMesh({
    signaling: rightSignal, authorizePeer: allowPeer,
    RTCPeerConnectionImpl: FakePeerConnection,
    onDataChannel: async value => rightChannels.push(value)
  });
  try {
    await Promise.all([left.start(), right.start()]);
    await waitFor(() => FakePeerConnection.instances.length === 2 &&
      FakePeerConnection.instances.some(pc => pc.remoteDescription?.type === "answer") &&
      FakePeerConnection.instances.some(pc => pc.remoteDescription?.type === "offer"));
    const offerer = FakePeerConnection.instances.find(pc => pc.localDescription?.type === "offer");
    const answerer = FakePeerConnection.instances.find(pc => pc.localDescription?.type === "answer");
    assert.ok(offerer);
    assert.ok(answerer);
    assert.equal(offerer.remoteDescription.type, "answer");
    assert.equal(answerer.remoteDescription.type, "offer");
    assert.equal(leftChannels.length, 1);
    assert.equal(rightChannels.length, 1);
    assert.ok(leftChannels[0].capabilities.includes("webrtc-ephemeral-text-presence-v1"));
    assert.ok(rightChannels[0].capabilities.includes("webrtc-ephemeral-text-presence-v1"));
  } finally {
    left.close();
    right.close();
  }
});


test("forwards durable identity proof and signed grant to the product access policy", async () => {
  FakePeerConnection.instances = [];
  const [leftSignal, rightSignal] = createPair();
  const leftProof = { identityPublicKey: { kty: "EC", crv: "P-256", x: "left", y: "left" }, proof: {}, signature: "left-signature" };
  const rightProof = { identityPublicKey: { kty: "EC", crv: "P-256", x: "right", y: "right" }, proof: {}, signature: "right-signature" };
  const leftGrant = { grantId: "left-grant" };
  const rightGrant = { grantId: "right-grant" };
  let leftDecisionContext = null;
  let rightDecisionContext = null;
  let leftProofCalls = 0;
  let rightProofCalls = 0;
  const left = createWebRtcMesh({
    signaling: leftSignal, projectId: "shared-project",
    identityProofProvider: async context => {
      leftProofCalls++;
      assert.equal(context.signalingSessionId, leftSignal.sessionId);
      return leftProof;
    },
    accessGrant: leftGrant,
    authorizePeer: async ({ context }) => {
      leftDecisionContext = context;
      return { allowed: true, permissions: ["read"] };
    },
    RTCPeerConnectionImpl: FakePeerConnection
  });
  const right = createWebRtcMesh({
    signaling: rightSignal, projectId: "shared-project",
    identityProofProvider: async context => {
      rightProofCalls++;
      assert.equal(context.signalingSessionId, rightSignal.sessionId);
      return rightProof;
    },
    accessGrant: rightGrant,
    authorizePeer: async ({ context }) => {
      rightDecisionContext = context;
      return { allowed: true, permissions: ["read"] };
    },
    RTCPeerConnectionImpl: FakePeerConnection
  });
  try {
    await Promise.all([left.start(), right.start()]);
    await waitFor(() => leftDecisionContext?.identityProof && rightDecisionContext?.identityProof);
    await waitFor(() => leftProofCalls + rightProofCalls >= 3);
    assert.deepEqual(leftDecisionContext.identityProof, rightProof);
    assert.deepEqual(leftDecisionContext.accessGrant, rightGrant);
    assert.deepEqual(rightDecisionContext.identityProof, leftProof);
    assert.deepEqual(rightDecisionContext.accessGrant, leftGrant);
  } finally {
    left.close();
    right.close();
  }
});

test("sends the SDP answer without waiting for the remote DataChannel event", async () => {
  FakePeerConnection.instances = [];
  FakePeerConnection.emitDataChannel = false;
  const [leftSignal, rightSignal] = createPair();
  const rightStates = [];
  const left = createWebRtcMesh({
    signaling: leftSignal, authorizePeer: allowPeer,
    RTCPeerConnectionImpl: FakePeerConnection
  });
  const right = createWebRtcMesh({
    signaling: rightSignal, authorizePeer: allowPeer,
    RTCPeerConnectionImpl: FakePeerConnection,
    onPeerState: state => rightStates.push(state)
  });
  try {
    await Promise.all([left.start(), right.start()]);
    await waitFor(() => rightStates.some(state => state.state === "answer-sent"));
    const answerer = FakePeerConnection.instances.find(pc => pc.localDescription?.type === "answer");
    assert.ok(answerer, "le pair récepteur doit envoyer sa réponse SDP sans attendre le DataChannel");
  } finally {
    left.close();
    right.close();
    FakePeerConnection.emitDataChannel = true;
  }
});

test("does not create a peer connection when the product access policy denies the participant", async () => {
  FakePeerConnection.instances = [];
  const [leftSignal, rightSignal] = createPair();
  const states = [];
  const left = createWebRtcMesh({
    signaling: leftSignal, authorizePeer: allowPeer,
    RTCPeerConnectionImpl: FakePeerConnection
  });
  const right = createWebRtcMesh({
    signaling: rightSignal,
    authorizePeer: async () => ({ allowed: false }),
    RTCPeerConnectionImpl: FakePeerConnection,
    onPeerState: state => states.push(state)
  });
  try {
    await Promise.all([left.start(), right.start()]);
    await waitFor(() => states.some(state => state.state === "denied"));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(FakePeerConnection.instances.length, 1);
    assert.equal(right.peerIds.length, 0);
  } finally {
    left.close();
    right.close();
  }
});

test("rejects missing access policy and invalid ICE configuration", () => {
  const [signal] = createPair();
  assert.throws(() => createWebRtcMesh({ signaling: signal }), /authorizePeer/);
  assert.throws(() => createWebRtcMesh({
    signaling: signal, authorizePeer: allowPeer,
    iceServers: [{ urls: "https://not-an-ice-server" }],
    RTCPeerConnectionImpl: FakePeerConnection
  }), /URL ICE/);
  assert.throws(() => createWebRtcMesh({ signaling: signal, authorizePeer: allowPeer,
    dataChannels: [{ label: "duplicate" }, { label: "duplicate" }], RTCPeerConnectionImpl: FakePeerConnection }), /canaux WebRTC/);
  assert.throws(() => createWebRtcMesh({ signaling: signal, authorizePeer: allowPeer,
    capabilities: ["../invalid"], RTCPeerConnectionImpl: FakePeerConnection }), /capacités WebRTC/);
});

test("negotiates isolated document and presentation DataChannels for each authorized peer", async () => {
  FakePeerConnection.instances = [];
  FakePeerConnection.emitDataChannel = true;
  const [leftSignal, rightSignal] = createPair();
  const received = { left: [], right: [] };
  const remoteCapabilities = [];
  const channels = [{ label: "paillasse-sync-v1", ordered: true }, { label: "paillasse-presentation-v1", ordered: true }];
  const left = createWebRtcMesh({ signaling: leftSignal, authorizePeer: allowPeer, dataChannels: channels,
    capabilities: [WEBRTC_PRESENTATION_CAPABILITY], RTCPeerConnectionImpl: FakePeerConnection,
    onDataChannel: async value => { received.left.push(value.label); remoteCapabilities.push(value.capabilities); } });
  const right = createWebRtcMesh({ signaling: rightSignal, authorizePeer: allowPeer, dataChannels: channels,
    capabilities: [WEBRTC_PRESENTATION_CAPABILITY], RTCPeerConnectionImpl: FakePeerConnection,
    onDataChannel: async value => { received.right.push(value.label); remoteCapabilities.push(value.capabilities); } });
  try {
    await Promise.all([left.start(), right.start()]);
    await waitFor(() => received.left.length === 2 && received.right.length === 2);
    assert.deepEqual(received.left.sort(), ["paillasse-presentation-v1", "paillasse-sync-v1"]);
    assert.deepEqual(received.right.sort(), ["paillasse-presentation-v1", "paillasse-sync-v1"]);
    assert.equal(remoteCapabilities.length, 4);
    assert.ok(remoteCapabilities.every(values => values.includes(WEBRTC_PRESENTATION_CAPABILITY)));
    assert.ok(remoteCapabilities.every(values => !values.includes("webrtc-datachannel-sync-v1")));
  } finally { left.close(); right.close(); }
});

test("pauses and resumes peer discovery without closing the mesh", async () => {
  FakePeerConnection.instances = [];
  const [signal] = createPair();
  const mesh = createWebRtcMesh({ signaling: signal, authorizePeer: allowPeer,
    helloIntervalMs: 1000, RTCPeerConnectionImpl: FakePeerConnection });
  try {
    await mesh.start();
    const initialMessages = signal.sent.length;
    assert.ok(initialMessages >= 1);
    mesh.stopDiscovery();
    await new Promise(resolve => setTimeout(resolve, 1050));
    assert.equal(signal.sent.length, initialMessages);
    assert.equal(await mesh.startDiscovery(), true);
    assert.ok(signal.sent.length > initialMessages);
    mesh.stopDiscovery();
  } finally { mesh.close(); }
});
