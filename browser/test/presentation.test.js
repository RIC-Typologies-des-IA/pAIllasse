import test from "node:test";
import assert from "node:assert/strict";
import { createPresentationFollower, createPresentationSession } from "../src/collaboration/presentation.js";

function session() {
  return createPresentationSession({
    sessionId: "session-1", projectId: "project-1", coordinatorId: "alice",
    participants: ["alice", "bob", "carol"], presenters: ["alice"],
    initialState: { route: "/chat", resourceId: "conversation-1" },
    now: () => 1234
  });
}

test("serializes commands from every co-presenter into one shared sequence", () => {
  const room = session();
  room.addCoPresenter("alice", "bob", { accepted: true });
  const first = room.command("alice", "navigate", { route: "/documents", resourceId: "doc-1" }, "cmd-1");
  const second = room.command("bob", "navigate", { route: "/chat", resourceId: "conversation-2" }, "cmd-2");
  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);
  assert.equal(room.getSnapshot().state.resourceId, "conversation-2");
  assert.deepEqual(room.getSnapshot().presenters, ["alice", "bob"]);
});

test("transfers the lead presenter without resetting the current presentation", () => {
  const room = session();
  room.command("alice", "navigate", { route: "/documents", resourceId: "doc-42" }, "cmd-before");
  room.requestTransfer("alice", "bob");
  const after = room.acceptTransfer("bob");
  assert.equal(after.leadPresenterId, "bob");
  assert.equal(after.epoch, 2);
  assert.equal(after.sequence, 1);
  assert.equal(after.state.resourceId, "doc-42");
  assert.deepEqual(after.presenters, ["bob"]);
  assert.throws(() => room.command("alice", "navigate", { route: "/chat" }, "stale"), /ne peut pas piloter/);
  const resumed = room.command("bob", "navigate", { route: "/chat", resourceId: "c-2" }, "cmd-after");
  assert.equal(resumed.sequence, 2);
  assert.equal(resumed.epoch, 2);
});

test("rejects unaccepted co-presenters, duplicate commands and stale epochs", () => {
  const room = session();
  assert.throws(() => room.addCoPresenter("alice", "bob"), /doit accepter/);
  assert.throws(() => room.command("bob", "navigate", { route: "/chat" }, "cmd-x"), /ne peut pas piloter/);
  room.command("alice", "navigate", { route: "/chat" }, "cmd-x");
  assert.throws(() => room.command("alice", "navigate", { route: "/chat" }, "cmd-x"), /déjà traitée/);
  assert.throws(() => room.command("alice", "navigate", { route: "javascript:alert(1)" }, "cmd-y"), /Destination/);
  assert.throws(() => room.applyRemoteCommand({
    protocol: "paillasse.presentation.v1", sessionId: "session-1",
    epoch: 0, sequence: 2, commandId: "late", actorId: "alice",
    kind: "navigate", payload: { route: "/late" }
  }), /obsolète/);
});

test("applies committed commands in exact order and refuses gaps", () => {
  const sender = session();
  const receiver = session();
  const command = sender.command("alice", "navigate", { route: "/documents", resourceId: "d-1" }, "ordered-1");
  assert.throws(() => receiver.applyRemoteCommand({ ...command, sequence: 2 }), /hors séquence/);
  assert.deepEqual(receiver.applyRemoteCommand(command), command);
  assert.equal(receiver.getSnapshot().state.resourceId, "d-1");
});

test("follower can leave and resume without losing its personal interface state", () => {
  let local = { route: "/private", panel: "settings" };
  const applied = [];
  const follower = createPresentationFollower({
    captureLocalState: () => local,
    restoreLocalState: value => { local = value; },
    applyPresentationState: value => { applied.push(value); local = value; }
  });
  const snapshot = { state: { route: "/shared", resourceId: "doc-1" } };
  assert.equal(follower.follow(snapshot), true);
  assert.equal(local.route, "/shared");
  assert.equal(follower.leave(), true);
  assert.deepEqual(local, { route: "/private", panel: "settings" });
  assert.equal(follower.resume(snapshot), true);
  assert.equal(applied.length, 2);
});

test("co-presenter removal revokes future commands", () => {
  const room = session();
  room.addCoPresenter("alice", "bob", { accepted: true });
  room.removeCoPresenter("alice", "bob");
  assert.throws(() => room.command("bob", "navigate", { route: "/x" }, "revoked"), /ne peut pas piloter/);
});

test("shares scroll only when explicitly enabled and validates the option state", () => {
  const room = session();
  assert.equal(room.command("alice", "scroll", { x: 10, y: 20 }, "scroll-disabled"), null);
  assert.equal(room.getSnapshot().sequence, 0);
  room.command("alice", "set-options", {
    synchronizeScroll: true, synchronizeSelection: false
  }, "options-1");
  const scroll = room.command("alice", "scroll", { x: 10, y: 20 }, "scroll-enabled");
  assert.equal(scroll.sequence, 2);
  assert.deepEqual(room.getSnapshot().state.scroll, { x: 10, y: 20 });
  assert.throws(() => room.command("alice", "set-options", {
    synchronizeScroll: "yes", synchronizeSelection: false
  }, "options-invalid"), /Options/);
});
