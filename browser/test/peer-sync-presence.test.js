import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { createPeerSyncHub } from "../src/collaboration/peer-sync.js";
import { WEBRTC_PRESENCE_CAPABILITY } from "../src/collaboration/protocol.js";

class FakeChannel {
  constructor() {
    this.readyState = "open";
    this.bufferedAmount = 0;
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
  send(data) {
    if (this.readyState !== "open" || !this.peer || this.peer.readyState !== "open") {
      throw new Error("Canal fermé.");
    }
    const copy = data.slice();
    queueMicrotask(() => this.peer.dispatch("message", { data: copy }));
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.dispatch("close", {});
  }
}

async function makePair(leftCapabilities, rightCapabilities) {
  const leftDoc = new Y.Doc();
  const rightDoc = new Y.Doc();
  const leftPresence = [];
  const rightPresence = [];
  const left = createPeerSyncHub({
    doc: leftDoc, localPermissions: ["read", "write"],
    authorizePeer: async () => ({ allowed: true, permissions: ["read", "write"] }),
    onPresence: value => leftPresence.push(value)
  });
  const right = createPeerSyncHub({
    doc: rightDoc, localPermissions: ["read", "write"],
    authorizePeer: async () => ({ allowed: true, permissions: ["read", "write"] }),
    onPresence: value => rightPresence.push(value)
  });
  const leftChannel = new FakeChannel();
  const rightChannel = new FakeChannel();
  leftChannel.peer = rightChannel;
  rightChannel.peer = leftChannel;
  await left.attachDataChannel("right", leftChannel, { capabilities: rightCapabilities });
  await right.attachDataChannel("left", rightChannel, { capabilities: leftCapabilities });
  return {
    left, right, leftDoc, rightDoc, leftPresence, rightPresence,
    close() {
      left.close();
      right.close();
      leftDoc.destroy();
      rightDoc.destroy();
    }
  };
}

test("shares bounded ephemeral presence only with peers that negotiated the capability", async () => {
  const pair = await makePair(
    [WEBRTC_PRESENCE_CAPABILITY], [WEBRTC_PRESENCE_CAPABILITY]
  );
  try {
    const payload = {
      kind: "text-selection", blockId: "block-a",
      start: [1, 2, 3], end: [4, 5, 6]
    };
    assert.equal(pair.left.publishPresence(payload), 1);
    for (let attempt = 0; attempt < 50 && !pair.rightPresence.length; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    assert.equal(pair.rightPresence[0].presence.blockId, "block-a");
    assert.throws(() => pair.left.publishPresence({
      kind: "text-selection", blockId: "block-a", start: ["bad"], end: [1]
    }), /Présence collaborative invalide/);
  } finally { pair.close(); }
});

test("keeps document synchronization compatible when the remote peer has no presence capability", async () => {
  const pair = await makePair(
    [WEBRTC_PRESENCE_CAPABILITY], []
  );
  try {
    assert.equal(pair.left.publishPresence({
      kind: "text-selection", blockId: "block-a", start: [1], end: [2]
    }), 0);
    pair.rightDoc.getText("legacy-document").insert(0, "legacy update");
    for (let attempt = 0; attempt < 50 && pair.leftDoc.getText("legacy-document").toString() !== "legacy update"; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    assert.equal(pair.leftDoc.getText("legacy-document").toString(), "legacy update");
    assert.equal(pair.leftPresence.length, 0);
  } finally { pair.close(); }
});
