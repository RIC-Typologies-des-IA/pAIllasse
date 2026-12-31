import test from "node:test";
import assert from "node:assert/strict";
import { createWebRtcMesh } from "../src/collaboration/webrtc-mesh.js";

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
    this.localChannel = new FakeDataChannel();
    this.localChannel.label = label;
    this.localChannel.options = options;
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
    if (description.type === "offer" && FakePeerConnection.emitDataChannel) {
      const channel = new FakeDataChannel();
      queueMicrotask(() => this.dispatch("datachannel", { channel }));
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


test("fetches ephemeral TURN credentials before constructing a new peer connection", async () => {
  FakePeerConnection.instances = [];
  const [leftSignal, rightSignal] = createPair();
  const turnRequests = [];
  const left = createWebRtcMesh({
    signaling: leftSignal, authorizePeer: allowPeer,
    iceServersProvider: async context => {
      turnRequests.push(context);
      return [{
        urls: ["turns:turn.example.test:5349?transport=tcp"],
        username: "ephemeral-user",
        credential: "ephemeral-secret"
      }];
    },
    RTCPeerConnectionImpl: FakePeerConnection
  });
  const right = createWebRtcMesh({
    signaling: rightSignal, authorizePeer: allowPeer,
    RTCPeerConnectionImpl: FakePeerConnection
  });
  try {
    await Promise.all([left.start(), right.start()]);
    await waitFor(() => FakePeerConnection.instances.length === 2);
    assert.equal(turnRequests.length, 1);
    assert.equal(turnRequests[0].role, "offerer");
    const configured = FakePeerConnection.instances.find(pc =>
      pc.configuration.iceServers.some(server => server.username === "ephemeral-user"));
    assert.ok(configured);
    assert.equal(configured.configuration.iceServers[0].credential, "ephemeral-secret");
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
});
