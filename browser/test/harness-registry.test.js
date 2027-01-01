import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import {
  executeHarnessRelease, listHarnessReleases, loadActiveHarnessRelease, loadHarnessRelease,
  normalizeHarnessDefinition, promoteHarnessRelease, publishHarnessRelease, validateHarnessDefinition
} from "../src/harness/registry.js";

const digest = "a".repeat(64);
const definition = (version = "1.0.0", model = "engine-v1") => ({
  schemaVersion: 1, id: "group-assistant", version, metadata: { title: "Assistant collectif" },
  graph: { schemaVersion: 1, start: "answer", steps: [{ id: "answer", type: "model", input: "prompt", engineRef: model }] },
  components: [
    { id: model, version: "1.0.0", digest, kind: "engine", machineId: "machine:" + "c".repeat(64), engineId: "engine:machine:" + "c".repeat(64) + ":" + model, distribution: "external", grantRef: "grant:" + model, dependencies: [] },
    { id: "algorithm-base", version: "1.0.0", digest, kind: "algorithm", distribution: "embedded", redistributionAllowed: true, dependencies: [] }
  ]
});

async function withDatabase(run) {
  const name = "harness-registry-" + crypto.randomUUID();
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

test("normalizes a composable harness and rejects secret-bearing manifests", () => {
  const normalized = normalizeHarnessDefinition(definition());
  assert.equal(normalized.graph.steps[0].engineRef, "engine-v1");
  assert.equal(normalized.components.length, 2);
  assert.throws(() => normalizeHarnessDefinition({ ...definition(), metadata: { apiKey: "never" } }), /Champ secret interdit/);
  const missingEngine = definition();
  missingEngine.graph.steps[0].engineRef = "unlisted-engine";
  assert.throws(() => normalizeHarnessDefinition(missingEngine), /moteur référencé.*pas déclaré/);
  const unboundEngine = definition();
  delete unboundEngine.components[0].machineId;
  assert.throws(() => normalizeHarnessDefinition(unboundEngine), /rattaché à un identifiant de machine/);
});

test("validates exact dependency closure and rejects substitution and cycles", async () => {
  const valid = definition();
  valid.components[0].dependencies = [{ id: "algorithm-base", version: "1.0.0", digest }];
  assert.equal((await validateHarnessDefinition(valid)).status, "passed");
  const missing = structuredClone(valid);
  missing.components[0].dependencies[0].digest = "b".repeat(64);
  assert.throws(() => normalizeHarnessDefinition(missing), /absente ou substituée/);
  const cyclic = structuredClone(valid);
  cyclic.components[1].dependencies = [{ id: "engine-v1", version: "1.0.0", digest }];
  assert.throws(() => normalizeHarnessDefinition(cyclic), /Cycle/);
});

test("publishes immutable releases and advances the active pointer atomically", async () => {
  await withDatabase(async db => {
    const first = await publishHarnessRelease(db, "product-a", "project-1", definition(), { expectedActiveReleaseId: null });
    assert.equal((await loadActiveHarnessRelease(db, "product-a", "project-1")).releaseId, first.releaseId);
    await assert.rejects(() => publishHarnessRelease(db, "product-a", "project-1", definition("1.0.0"), {
      expectedActiveReleaseId: first.releaseId
    }));
    const second = await publishHarnessRelease(db, "product-a", "project-1", definition("2.0.0", "engine-v2"), {
      expectedActiveReleaseId: first.releaseId
    });
    assert.equal((await loadActiveHarnessRelease(db, "product-a", "project-1")).releaseId, second.releaseId);
    assert.equal((await loadHarnessRelease(db, "product-a", "project-1", first.releaseId)).digest, first.digest);
    assert.equal((await listHarnessReleases(db, "product-a", "project-1")).length, 2);
  });
});

test("rejects stale compare-and-swap activation and supports explicit rollback", async () => {
  await withDatabase(async db => {
    const first = await publishHarnessRelease(db, "product-a", "project-1", definition(), { expectedActiveReleaseId: null });
    const second = await publishHarnessRelease(db, "product-a", "project-1", definition("2.0.0", "engine-v2"), { expectedActiveReleaseId: first.releaseId });
    await assert.rejects(() => promoteHarnessRelease(db, "product-a", "project-1", first.releaseId, {
      expectedActiveReleaseId: first.releaseId
    }), /abort|interrompue|transaction/i);
    await promoteHarnessRelease(db, "product-a", "project-1", first.releaseId, { expectedActiveReleaseId: second.releaseId });
    assert.equal((await loadActiveHarnessRelease(db, "product-a", "project-1")).releaseId, first.releaseId);
    assert.equal((await listHarnessReleases(db, "product-a", "project-1")).length, 2);
  });
});

test("executes a pinned release and records harness and algorithm provenance", async () => {
  await withDatabase(async db => {
    const release = await publishHarnessRelease(db, "product-a", "project-1", definition());
    const result = await executeHarnessRelease(release, {
      context: { prompt: "bonjour" },
      traceContext: { runId: "run-1", branchId: "main", providerByStep: { answer: "provider-x" }, modelByStep: { answer: "model-x" }, engineIdByStep: { answer: "engine:machine:" + "d".repeat(64) + ":resolved-engine" }, machineIdByStep: { answer: "machine:" + "d".repeat(64) } },
      executors: { model: async ({ input }) => ({ content: input }) }
    });
    assert.equal(result.values.answer.content, "bonjour");
    assert.equal(result.trace[0].harnessReleaseId, release.releaseId);
    assert.equal(result.trace[0].harnessDigest, release.digest);
    assert.equal(result.trace[0].provider, "provider-x");
    assert.equal(result.trace[0].declaredEngineId, "engine:machine:" + "c".repeat(64) + ":engine-v1");
    assert.equal(result.trace[0].declaredMachineId, "machine:" + "c".repeat(64));
    assert.equal(result.trace[0].engineId, "engine:machine:" + "d".repeat(64) + ":resolved-engine");
    assert.equal(result.trace[0].machineId, "machine:" + "d".repeat(64));
    assert.equal(result.trace[0].algorithmBundle[0].id, "algorithm-base");
  });
});

test("does not execute a release whose manifest was changed after validation", async () => {
  const validation = await validateHarnessDefinition(definition());
  const fake = { releaseId: "x", digest: validation.harnessDigest, validation, definition: definition() };
  fake.definition.metadata.title = "tampered";
  await assert.rejects(() => executeHarnessRelease(fake), /empreinte/);
});
