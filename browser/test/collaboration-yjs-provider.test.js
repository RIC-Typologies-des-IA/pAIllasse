import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { createSharedProjectDoc } from "../src/collaboration/shared-project.js";
import { createYjsProvider } from "../src/collaboration/yjs-provider.js";

class FakeDataChannel extends EventTarget {
  constructor() {
    super();
    this.readyState = "connecting";
    this.bufferedAmount = 0;
    this.bufferedAmountLowThreshold = 0;
    this.binaryType = "";
    this.peer = null;
  }
  open() { this.readyState = "open"; this.dispatchEvent(new Event("open")); }
  send(data) {
    if (this.readyState !== "open" || !this.peer) throw new Error("channel unavailable");
    const copy = data instanceof Uint8Array ? data.slice() : data;
    this.peer.dispatchEvent(new MessageEvent("message", { data: copy }));
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.dispatchEvent(new Event("close"));
  }
}
function channelPair() {
  const left = new FakeDataChannel(), right = new FakeDataChannel();
  left.peer = right;
  right.peer = left;
  return [left, right];
}
const settle = () => new Promise(resolve => setTimeout(resolve, 60));

test("creates a project-scoped shared Yjs model without mixing project identities", () => {
  const doc = new Y.Doc();
  const project = createSharedProjectDoc("project-a", { doc });
  assert.equal(project.root.get("projectId"), "project-a");
  assert.equal(project.root.get("schemaVersion"), 1);
  assert.ok(project.getDocumentText("doc-1", "Texte") instanceof Y.Text);
  assert.ok(project.getPromptText("prompt-1", "Prompt") instanceof Y.Text);
  assert.ok(project.getDocumentComments("doc-1") instanceof Y.Array);
  assert.throws(() => createSharedProjectDoc("project-b", { doc }), /autre projet/);
  doc.destroy();
});

test("merges concurrent text edits and exchanges presence over the data channel", async () => {
  const leftDoc = new Y.Doc(), rightDoc = new Y.Doc();
  const leftProject = createSharedProjectDoc("project-1", { doc: leftDoc });
  const rightProject = createSharedProjectDoc("project-1", { doc: rightDoc });
  const leftText = leftProject.getDocumentText("doc-1", "hello");
  const rightText = rightProject.getDocumentText("doc-1", "hello");
  leftText.insert(5, " A");
  rightText.insert(5, " B");
  const [leftChannel, rightChannel] = channelPair();
  const left = createYjsProvider({ doc: leftDoc, channel: leftChannel, user: { id: "alice", name: "Alice" } });
  const right = createYjsProvider({ doc: rightDoc, channel: rightChannel, user: { id: "bob", name: "Bob" } });
  leftChannel.open();
  rightChannel.open();
  await settle();
  assert.equal(leftText.toString(), rightText.toString());
  assert.match(leftText.toString(), /A/);
  assert.match(leftText.toString(), /B/);
  assert.equal(right.awareness.getStates().get(leftDoc.clientID).user.id, "alice");
  assert.equal(left.awareness.getStates().get(rightDoc.clientID).user.id, "bob");
  left.close();
  right.close();
  leftDoc.destroy();
  rightDoc.destroy();
});

test("chunks large Yjs updates below the data-channel message limit", async () => {
  const leftDoc = new Y.Doc(), rightDoc = new Y.Doc();
  const leftProject = createSharedProjectDoc("project-large", { doc: leftDoc });
  const rightProject = createSharedProjectDoc("project-large", { doc: rightDoc });
  const largeText = "x".repeat(150000);
  leftProject.getDocumentText("large-doc", largeText);
  rightProject.getDocumentText("large-doc", "");
  const [leftChannel, rightChannel] = channelPair();
  const left = createYjsProvider({ doc: leftDoc, channel: leftChannel, chunkBytes: 8192 });
  const right = createYjsProvider({ doc: rightDoc, channel: rightChannel, chunkBytes: 8192 });
  leftChannel.open();
  rightChannel.open();
  await settle();
  assert.equal(rightProject.getDocumentText("large-doc").toString().length, 150000);
  left.close();
  right.close();
  leftDoc.destroy();
  rightDoc.destroy();
});
