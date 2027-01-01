import test from "node:test";
import assert from "node:assert/strict";
import {
  listAvailableEngines, localProfilesToEngineCatalog, mergeEngineCatalog, normalizeEngineAdvertisement
} from "../src/inference/engine-catalog.js";

const machineA = "machine:" + "a".repeat(64);
const machineB = "machine:" + "b".repeat(64);
const ad = (machineId, localId = "local-model", status = "available", observedAt = 1) => ({
  engineId: "engine:" + machineId + ":" + localId, machineId, localId,
  provider: "openai-compatible", model: "qwen-local", tasks: ["llm"],
  status, revision: "v1", observedAt, peerId: "peer:" + machineId, ownerIdentityId: "participant:abc"
});

test("global engine ids distinguish same-named local engines on different machines", () => {
  const first = normalizeEngineAdvertisement(ad(machineA));
  const second = normalizeEngineAdvertisement(ad(machineB));
  assert.notEqual(first.engineId, second.engineId);
  assert.equal(first.machineId, machineA);
  assert.equal(second.machineId, machineB);
});

test("rejects engine ids not bound to the advertising machine", () => {
  assert.throws(() => normalizeEngineAdvertisement({
    ...ad(machineA), engineId: "engine:" + machineB + ":local-model"
  }), /n'est pas rattaché/);
});

test("merges repeated advertisements by global engine id without silent substitution", () => {
  const merged = mergeEngineCatalog([ad(machineA, "one", "offline", 1)], [ad(machineA, "one", "available", 2)]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "available");
  assert.throws(() => mergeEngineCatalog([ad(machineA, "one")], [{
    ...ad(machineA, "one"), model: "different-model", observedAt: 3
  }]), /annonces incompatibles/);
});

test("filters only engines that are available and support the requested task", () => {
  const catalog = mergeEngineCatalog([
    ad(machineA, "one", "available", 1),
    { ...ad(machineB, "two", "offline", 1), tasks: ["llm"] }
  ]);
  assert.equal(listAvailableEngines(catalog, "llm").length, 1);
  assert.equal(listAvailableEngines(catalog, "transcription").length, 0);
});

test("builds machine-scoped catalog entries from local inference profiles", () => {
  const catalog = localProfilesToEngineCatalog([
    { id: "profile-a", provider: "openai-compatible", model: "local", task: "llm" }
  ], machineA, { observedAt: 123 });
  assert.equal(catalog[0].engineId, "engine:" + machineA + ":profile-a");
  assert.equal(catalog[0].status, "configured");
});
