import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import {
  appendProjectSnapshotReference, loadProjectSnapshotManifest,
  findProjectSnapshotReference
} from "../src/documents/snapshot-manifest.js";
import {
  publishCollaborativeDocumentSnapshot, restoreCollaborativeDocumentSnapshot
} from "../src/documents/gateway-snapshots.js";

async function withDatabase(run) {
  const name = "snapshot-manifest-" + crypto.randomUUID();
  const database = await openPaillasseDatabase({ name });
  try { await run(database); }
  finally {
    database.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("appends immutable gateway references to the project manifest and restores by revision", async () => {
  await withDatabase(async database => {
    const productId = "org.ric.snapshot-test";
    const snapshot = new TextEncoder().encode("project revision one");
    const calls = [];
    const storage = {
      async putVersion(input) {
        calls.push(["put", input.revisionId]);
        return {
          projectId: input.projectId, resourceId: input.resourceId,
          revisionId: input.revisionId, digest: "a".repeat(64),
          byteLength: input.content.byteLength,
          gatewayId: "gateway:machine:storage",
          machineId: "machine:" + "b".repeat(64)
        };
      },
      async getVersion(input) {
        calls.push(["get", input.revisionId]);
        assert.equal(input.digest, "a".repeat(64));
        return snapshot;
      }
    };
    const room = {
      projectId: "project:one", resourceId: "document:one",
      async flush() {}, exportSnapshot: () => snapshot,
      applySnapshot(bytes, options) { this.restored = { bytes, options }; }
    };
    const published = await publishCollaborativeDocumentSnapshot({
      room, storage, revisionId: "revision:one", requestId: "snapshot-write-0001",
      database, productId
    });
    assert.equal(published.gatewayId, "gateway:machine:storage");
    const manifest = await loadProjectSnapshotManifest(database, productId, "project:one", "document:one");
    assert.equal(manifest.revision, 1);
    assert.equal(manifest.references.length, 1);
    assert.equal(manifest.references[0].gatewayId, "gateway:machine:storage");
    assert.equal(manifest.references[0].machineId, "machine:" + "b".repeat(64));

    const restored = await restoreCollaborativeDocumentSnapshot({
      room, storage, database, productId, revisionId: "revision:one",
      requestId: "snapshot-read-0001", persistLocally: false
    });
    assert.equal(restored.digest, "a".repeat(64));
    assert.deepEqual(room.restored.bytes, snapshot);
    assert.deepEqual(room.restored.options, { persistLocally: false });
    assert.deepEqual(calls, [["put", "revision:one"], ["get", "revision:one"]]);
  });
});

test("manifest appends are idempotent and reject rewriting a historical revision", async () => {
  await withDatabase(async database => {
    const productId = "org.ric.snapshot-test";
    const reference = {
      projectId: "project:one", resourceId: "document:one",
      revisionId: "revision:one", digest: "c".repeat(64), byteLength: 12
    };
    const first = await appendProjectSnapshotReference(database, productId, reference);
    assert.equal(first.revision, 1);
    const repeated = await appendProjectSnapshotReference(database, productId, reference);
    assert.equal(repeated.revision, 1);
    assert.equal(repeated.idempotent, true);
    await assert.rejects(appendProjectSnapshotReference(database, productId, {
      ...reference, digest: "d".repeat(64)
    }), /déjà liée à un autre contenu/);
    const manifest = await loadProjectSnapshotManifest(database, productId, "project:one", "document:one");
    assert.equal(manifest.references.length, 1);
    assert.equal((await findProjectSnapshotReference(
      database, productId, "project:one", "document:one", "revision:one"
    )).digest, "c".repeat(64));
  });
});

test("manifest compare-and-swap prevents a stale publisher from appending over a newer head", async () => {
  await withDatabase(async database => {
    const productId = "org.ric.snapshot-test";
    await appendProjectSnapshotReference(database, productId, {
      projectId: "project:one", resourceId: "document:one",
      revisionId: "revision:one", digest: "e".repeat(64)
    });
    await assert.rejects(appendProjectSnapshotReference(database, productId, {
      projectId: "project:one", resourceId: "document:one",
      revisionId: "revision:two", digest: "f".repeat(64)
    }, { expectedManifestRevision: 0 }), /a changé/);
    const manifest = await loadProjectSnapshotManifest(database, productId, "project:one", "document:one");
    assert.equal(manifest.references.length, 1);
  });
});
