import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import {
  dispatchFormalExperimentCommand,
  loadFormalExperimentState
} from "../src/experiments/formal-store.js";

async function withDatabase(run) {
  const name = "paillasse-formal-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try { await run(db); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("serializes concurrent experiment commands without lost updates", async () => {
  await withDatabase(async db => {
    await Promise.all([
      dispatchFormalExperimentCommand(db, "product-a", "project-1", { type: "CREATE_EXPERIENCE", experienceId: "exp-a" }),
      dispatchFormalExperimentCommand(db, "product-a", "project-1", { type: "CREATE_EXPERIENCE", experienceId: "exp-b" }),
      dispatchFormalExperimentCommand(db, "product-a", "project-1", { type: "CREATE_EXPERIENCE", experienceId: "exp-c" })
    ]);
    const state = await loadFormalExperimentState(db, "product-a", "project-1");
    assert.deepEqual(state.experiences.map(item => item.id).sort(), ["exp-a", "exp-b", "exp-c"]);
    assert.equal(state.experienceRevisions.length, 3);
    assert.equal(state.provenance.length, 3);
  });
});

test("keeps formal experiment records isolated by product and project", async () => {
  await withDatabase(async db => {
    await dispatchFormalExperimentCommand(db, "product-a", "shared-project-id", { type: "CREATE_EXPERIENCE", experienceId: "exp-a" });
    await dispatchFormalExperimentCommand(db, "product-b", "shared-project-id", { type: "CREATE_EXPERIENCE", experienceId: "exp-b" });
    await dispatchFormalExperimentCommand(db, "product-a", "other-project", { type: "CREATE_EXPERIENCE", experienceId: "exp-c" });
    assert.deepEqual((await loadFormalExperimentState(db, "product-a", "shared-project-id")).experiences.map(x => x.id), ["exp-a"]);
    assert.deepEqual((await loadFormalExperimentState(db, "product-b", "shared-project-id")).experiences.map(x => x.id), ["exp-b"]);
    assert.deepEqual((await loadFormalExperimentState(db, "product-a", "other-project")).experiences.map(x => x.id), ["exp-c"]);
  });
});

test("rejects an invalid command atomically without corrupting the stored aggregate", async () => {
  await withDatabase(async db => {
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", { type: "CREATE_EXPERIENCE", experienceId: "exp-a" });
    const before = await loadFormalExperimentState(db, "product-a", "project-1");
    await assert.rejects(
      dispatchFormalExperimentCommand(db, "product-a", "project-1", {
        type: "CREATE_CONFIGURATION", experienceId: "missing", configurationId: "cfg-a", revisionId: "cfg-a-r1", content: {}
      }),
      /Experience not found/
    );
    assert.deepEqual(await loadFormalExperimentState(db, "product-a", "project-1"), before);
  });
});

test("persists idempotency keys across reloads", async () => {
  await withDatabase(async db => {
    const command = {
      type: "CREATE_EXPERIENCE",
      experienceId: "exp-a",
      idempotencyKey: "request-123",
      at: "2026-01-01T00:00:00.000Z"
    };
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", command);
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", command);
    const state = await loadFormalExperimentState(db, "product-a", "project-1");
    assert.equal(state.experiences.length, 1);
    assert.equal(state.experienceRevisions.length, 1);
    assert.equal(state.provenance.length, 1);
  });
});
