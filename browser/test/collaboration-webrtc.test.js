import test from "node:test";
import assert from "node:assert/strict";
import { createWebRTCConnection, resolveIceServers } from "../src/collaboration/webrtc.js";

class FakeDataChannel {
  constructor() {
    this.readyState = "connecting";
    this.bufferedAmount = 0;
    this.sent = [];
    this.binaryType = "";
    this.bufferedAmountLowThreshold = 0;
  }
  send(data) { if (this.readyState !== "open") throw new Error("not open"); this.sent.push(data); }
  open() { this.readyState = "open"; this.onopen?.(); }
  close() { if (this.readyState === "closed") return; this.readyState = "closed"; this.onclose?.(); }
}

class FakePeerConnection {
  constructor(configuration) {
    this.configuration = configuration;
    this.connectionState = "new";
    this.iceConnectionState = "new";
    this.candidates = [];
    this.localDescription = null;
    this.remoteDescription = null;
    this.channel = null;
  }
  createDataChannel(label, options) {
    this.channel = new FakeDataChannel();
    this.channel.label = label;
    this.channel.options = options;
    return this.channel;
  }
  async createOffer() { return { type: "offer", sdp: "offer-sdp" }; }
  async createAnswer() { return { type: "answer", sdp: "answer-sdp" }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async setRemoteDescription(value) { this.remoteDescription = value; }
  async addIceCandidate(value) { this.candidates.push(value); }
  close() { this.connectionState = "closed"; this.onconnectionstatechange?.(); }
}

test("negotiates an initiator peer, queues early ICE and sends over its data channel", async () => {
  const signals = [], received = [], states = [];
  let closeCount = 0;
  const connection = createWebRTCConnection({
    RTCPeerConnectionImpl: FakePeerConnection,
    initiator: true,
    maxMessageBytes: 16,
    onSignal: signal => signals.push(signal),
    onMessage: message => received.push(message),
    onStateChange: state => states.push(state),
    onClose: () => closeCount++
  });
  const offer = await connection.createOffer();
  assert.equal(offer.type, "offer");
  await connection.addIceCandidate({ candidate: "early" });
  assert.equal(connection.peerConnection.candidates.length, 0);
  await connection.acceptAnswer({ type: "answer", sdp: "remote" });
  assert.deepEqual(connection.peerConnection.candidates, [{ candidate: "early" }]);
  connection.dataChannel.open();
  connection.send("hello");
  assert.deepEqual(connection.dataChannel.sent, ["hello"]);
  assert.throws(() => connection.send("this message is too long"), /volumineux/);
  connection.peerConnection.onicecandidate({ candidate: { toJSON: () => ({ candidate: "candidate:1" }) } });
  assert.equal(signals[0].type, "ice-candidate");
  assert.equal(signals[0].candidate.candidate, "candidate:1");
  connection.dataChannel.onmessage({ data: "remote-message" });
  assert.deepEqual(received, ["remote-message"]);
  connection.close();
  assert.equal(closeCount, 1);
});

test("accepts an offer as responder and adds ICE after the remote description", async () => {
  const connection = createWebRTCConnection({ RTCPeerConnectionImpl: FakePeerConnection, initiator: false });
  const channel = new FakeDataChannel();
  connection.peerConnection.ondatachannel({ channel });
  const answer = await connection.acceptOffer({ type: "offer", sdp: "remote-offer" });
  assert.equal(answer.type, "answer");
  await connection.addIceCandidate({ candidate: "late" });
  assert.deepEqual(connection.peerConnection.candidates, [{ candidate: "late" }]);
  channel.open();
  connection.send(new Uint8Array([1, 2, 3]));
  assert.equal(channel.sent[0].length, 3);
  connection.close();
});

test("resolves TURN credentials by reference without storing secrets in configuration", async () => {
  const servers = await resolveIceServers([
    { urls: ["turns:turn.example:5349"], username: "configured-user", credentialRef: "turn:primary" },
    { urls: "stun:stun.example:3478" }
  ], async ref => {
    assert.equal(ref, "turn:primary");
    return { username: "resolved-user", credential: "runtime-secret" };
  });
  assert.deepEqual(servers, [
    { urls: ["turns:turn.example:5349"], username: "configured-user", credential: "runtime-secret" },
    { urls: ["stun:stun.example:3478"] }
  ]);
  await assert.rejects(() => resolveIceServers([{ urls: "turn:turn.example", credentialRef: "turn:missing" }]), /résolveur de secrets/);
});
