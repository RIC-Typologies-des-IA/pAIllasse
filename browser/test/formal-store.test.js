import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase, putSetting } from "../src/storage/indexeddb.js";
import {
  dispatchFormalExperimentCommand,
  formalExperimentStorageKey,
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

test("prevents a product descriptor from crossing product-scoped storage", async () => {
  await withDatabase(async db => {
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", {
      type: "CREATE_EXPERIENCE", experienceId: "exp-a"
    });
    await assert.rejects(
      dispatchFormalExperimentCommand(db, "product-a", "project-1", {
        type: "CREATE_CONFIGURATION",
        experienceId: "exp-a",
        configurationId: "cfg-cross-product",
        revisionId: "cfg-cross-product-r1",
        content: {},
        productContext: {
          productId: "product-b",
          descriptorVersion: "1.0.0",
          descriptorSchemaVersion: 1,
          descriptorFingerprint: "sha256:" + "a".repeat(64),
          extensionVersions: {}
        }
      }),
      /different product scope/
    );
    const state = await loadFormalExperimentState(db, "product-a", "project-1");
    assert.equal(state.configurations.length, 0);
    assert.equal(state.experiences.length, 1);
  });
});

test("refuses to load a persisted aggregate whose immutable revision was altered", async () => {
  await withDatabase(async db => {
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", {
      type: "CREATE_EXPERIENCE", experienceId: "exp-a"
    });
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", {
      type: "CREATE_CONFIGURATION", experienceId: "exp-a",
      configurationId: "cfg-a", revisionId: "cfg-a-r1", content: { prompt: "original" }
    });
    const corrupted = await loadFormalExperimentState(db, "product-a", "project-1");
    corrupted.configurationRevisions[0].content.prompt = "tampered";
    await putSetting(db, "product-a", formalExperimentStorageKey("project-1"), corrupted, { projectId: "project-1" });
    await assert.rejects(loadFormalExperimentState(db, "product-a", "project-1"), /fingerprint mismatch/);
  });
});
