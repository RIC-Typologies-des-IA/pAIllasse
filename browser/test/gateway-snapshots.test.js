import test from "node:test";
import assert from "node:assert/strict";
import {
  publishCollaborativeDocumentSnapshot,
  restoreCollaborativeDocumentSnapshot
} from "../src/documents/gateway-snapshots.js";

test("publishes a flushed collaborative snapshot through the document-storage gateway", async () => {
  const snapshot = new Uint8Array([1, 2, 3, 4]);
  const order = [];
  const room = {
    projectId: "project:one",
    resourceId: "main-document",
    async flush() { order.push("flush"); },
    exportSnapshot() { order.push("export"); return snapshot; },
    applySnapshot() {}
  };
  let stored = null;
  const storage = {
    async putVersion(input) {
      stored = input;
      return { digest: "a".repeat(64), storage: "gateway" };
    },
    async getVersion() { return snapshot; }
  };
  const result = await publishCollaborativeDocumentSnapshot({
    room, storage, revisionId: "revision:one", requestId: "snapshot-write-0001"
  });
  assert.deepEqual(order, ["flush", "export"]);
  assert.equal(stored.projectId, "project:one");
  assert.equal(stored.resourceId, "main-document");
  assert.equal(stored.revisionId, "revision:one");
  assert.deepEqual(stored.content, snapshot);
  assert.equal(result.storage, "gateway");
});

test("restores only a snapshot for the exact project resource and preserves the caller's persistence choice", async () => {
  const snapshot = new Uint8Array([5, 6, 7]);
  let applied = null;
  const room = {
    projectId: "project:one",
    resourceId: "main-document",
    async flush() {},
    exportSnapshot() { return snapshot; },
    applySnapshot(bytes, options) { applied = { bytes, options }; }
  };
  const storage = {
    async putVersion() { return {}; },
    async getVersion(input) {
      assert.equal(input.digest, "b".repeat(64));
      return snapshot;
    }
  };
  const restored = await restoreCollaborativeDocumentSnapshot({
    room, storage,
    reference: {
      projectId: "project:one", resourceId: "main-document",
      revisionId: "revision:two", digest: "b".repeat(64)
    },
    requestId: "snapshot-read-0001",
    persistLocally: false
  });
  assert.deepEqual(applied.bytes, snapshot);
  assert.deepEqual(applied.options, { persistLocally: false });
  assert.equal(restored.revisionId, "revision:two");
  await assert.rejects(restoreCollaborativeDocumentSnapshot({
    room, storage,
    reference: {
      projectId: "project:one", resourceId: "other-document",
      revisionId: "revision:two", digest: "b".repeat(64)
    },
    requestId: "snapshot-read-0002"
  }), /ne correspond pas/);
});
