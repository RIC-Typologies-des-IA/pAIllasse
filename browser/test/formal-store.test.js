import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { getSetting, openPaillasseDatabase, putSetting } from "../src/storage/indexeddb.js";
import {
  dispatchFormalExperimentCommand,
  dispatchLegacyMigrationPlan,
  formalExperimentStorageKey,
  loadFormalExperimentState
} from "../src/experiments/formal-store.js";
import { buildLegacyMigrationPlan } from "../src/experiments/legacy-migration-plan.js";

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


function legacyFixture() {
  return {
    activeBranchId: "branch-active",
    branches: [
      { id: "branch-closed", name: "Ancien essai", parentBranchId: "main", turnIds: ["run-1"] },
      { id: "branch-active", name: "En cours", parentBranchId: "branch-closed", turnIds: [] }
    ],
    runs: [{ id: "run-1", branchId: "branch-closed", userMessage: "Question", assistantMessage: "Réponse" }]
  };
}

async function prepareMigration(db) {
  await dispatchFormalExperimentCommand(db, "product-a", "project-1", {
    type: "CREATE_EXPERIENCE", experienceId: "experience-1", revisionId: "experience-1-r1"
  });
  const base = await loadFormalExperimentState(db, "product-a", "project-1");
  const legacy = legacyFixture();
  const plan = buildLegacyMigrationPlan({
    legacyState: legacy,
    productId: "product-a",
    projectId: "project-1",
    experienceId: "experience-1",
    baseFormalState: base,
    branchDecisions: {
      "branch-closed": { workSessionId: "session-closed", status: "closed", datasetId: "dataset-1", datasetRevisionId: "dataset-1-r1" },
      "branch-active": { workSessionId: "session-active", status: "active" }
    },
    runDecisions: { "run-1": { action: "include" } },
    at: "2026-03-01T00:00:00.000Z"
  });
  return { legacy, plan };
}

test("commits an approved migration plan atomically and retries it idempotently", async () => {
  await withDatabase(async db => {
    const { legacy, plan } = await prepareMigration(db);
    await putSetting(db, "product-a", "legacy-experiments:project-1", legacy, { projectId: "project-1" });
    const first = await dispatchLegacyMigrationPlan(db, "product-a", "project-1", plan);
    const second = await dispatchLegacyMigrationPlan(db, "product-a", "project-1", plan);
    assert.deepEqual(second, first);
    assert.equal(first.workSessions.length, 2);
    assert.equal(first.datasets.length, 1);
    assert.equal(first.datasetRevisions[0].items[0].payload.userMessage, "Question");
    assert.equal((await getSetting(db, "product-a", "legacy-experiments:project-1")).runs.length, 1);
  });
});

test("rejects a stale migration plan without partially writing it", async () => {
  await withDatabase(async db => {
    const { legacy, plan } = await prepareMigration(db);
    await putSetting(db, "product-a", "legacy-experiments:project-1", legacy, { projectId: "project-1" });
    await dispatchFormalExperimentCommand(db, "product-a", "project-1", {
      type: "CREATE_EXPERIENCE", experienceId: "another-experience", revisionId: "another-experience-r1"
    });
    const before = await loadFormalExperimentState(db, "product-a", "project-1");
    await assert.rejects(dispatchLegacyMigrationPlan(db, "product-a", "project-1", plan), /state changed after the migration preview/);
    assert.deepEqual(await loadFormalExperimentState(db, "product-a", "project-1"), before);
    assert.equal((await getSetting(db, "product-a", "legacy-experiments:project-1")).runs.length, 1);
  });
});

test("rejects migration plans addressed to another product or project", async () => {
  await withDatabase(async db => {
    const { plan } = await prepareMigration(db);
    await assert.rejects(dispatchLegacyMigrationPlan(db, "product-b", "project-1", plan), /scope does not match/);
    await assert.rejects(dispatchLegacyMigrationPlan(db, "product-a", "project-2", plan), /scope does not match/);
  });
});
