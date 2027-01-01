import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase, getSetting } from "../src/storage/indexeddb.js";
import {
  loadInferenceProfiles, saveInferenceProfile, removeInferenceProfile, credentialForProfile,
  normalizeInferenceProfile, INFERENCE_PROFILES_KEY, loadLocalInferenceEngineCatalog,
  revokeInferenceProfileBrowserCredentialConsent
} from "../src/inference/profile-store.js";

async function withDatabase(run) {
  const name = "inference-profile-" + crypto.randomUUID();
  const productId = "org.ric.inference-test";
  const db = await openPaillasseDatabase({ name });
  try { await run(db, productId); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("stores provider profiles without embedding API secrets", async () => {
  await withDatabase(async (db, productId) => {
    const saved = await saveInferenceProfile(db, productId, {
      id: "openai-main", label: "OpenAI principal", task: "llm",
      provider: "openai-compatible", presetId: "openai",
      baseUrl: "https://api.openai.com/v1", model: "gpt-test", credentialRef: null,
      browserCredentialExposureAcknowledged: true
    }, { secret: "sk-test-secret" });
    assert.equal(saved.credentialRef, "provider-key:openai-main");
    assert.equal(await credentialForProfile(db, productId, saved), "sk-test-secret");
    const profiles = await getSetting(db, productId, INFERENCE_PROFILES_KEY);
    assert.equal(JSON.stringify(profiles).includes("sk-test-secret"), false);
    assert.equal(profiles[0].model, "gpt-test");
  });
});

test("refuses to store a provider key in the browser without explicit acknowledgement", async () => {
  await withDatabase(async (db, productId) => {
    await assert.rejects(saveInferenceProfile(db, productId, {
      id: "unacknowledged", task: "llm", provider: "openai-compatible",
      baseUrl: "https://api.provider.example/v1", model: "model-a", credentialRef: null
    }, { secret: "provider-secret" }), /confirmation explicite/);
    assert.equal(await getSetting(db, productId, INFERENCE_PROFILES_KEY), null);
  });
});

test("credential retrieval refuses legacy direct profiles until the user acknowledges exposure", async () => {
  await withDatabase(async (db, productId) => {
    const saved = await saveInferenceProfile(db, productId, {
      id: "legacy-direct", task: "llm", provider: "openai-compatible",
      baseUrl: "https://api.provider.example/v1", model: "model-a", credentialRef: null,
      browserCredentialExposureAcknowledged: true
    }, { secret: "provider-secret" });
    await assert.rejects(credentialForProfile(db, productId, {
      ...saved, browserCredentialExposureAcknowledged: false
    }), /confirmation explicite/);
  });
});

test("binds profiles and credential references to the owning machine", async () => {
  await withDatabase(async (db, productId) => {
    const machineA = "machine:" + "a".repeat(64);
    const machineB = "machine:" + "b".repeat(64);
    const profile = await saveInferenceProfile(db, productId, {
      id: "local-engine", task: "llm", provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:1234/v1", model: "local-model", credentialRef: null,
      browserCredentialExposureAcknowledged: true
    }, { machineId: machineA, secret: "machine-secret" });
    assert.equal(profile.machineId, machineA);
    assert.equal(profile.engineId, "engine:" + machineA + ":local-engine");
    assert.equal(profile.credentialRef, "provider-key:" + profile.engineId);
    assert.equal((await loadInferenceProfiles(db, { id: productId }, { machineId: machineA }))[0].engineId, profile.engineId);
    assert.deepEqual(await loadInferenceProfiles(db, { id: productId }, { machineId: machineB }), []);
    assert.equal(await credentialForProfile(db, productId, profile), "machine-secret");
  });
});

test("revokes browser credential exposure consent without deleting the credential", async () => {
  await withDatabase(async (db, productId) => {
    const profile = await saveInferenceProfile(db, productId, {
      id: "consent-revoke", task: "llm", provider: "openai-compatible",
      baseUrl: "https://api.provider.example/v1", model: "model-a", credentialRef: null,
      browserCredentialExposureAcknowledged: true
    }, { secret: "provider-secret" });
    const revoked = await revokeInferenceProfileBrowserCredentialConsent(db, productId, profile.id);
    assert.equal(revoked.browserCredentialExposureAcknowledged, false);
    await assert.rejects(credentialForProfile(db, productId, revoked), /confirmation explicite/);
    assert.equal(await credentialForProfile(db, productId, {
      ...revoked, browserCredentialExposureAcknowledged: true
    }), "provider-secret");
  });
});

test("loads product defaults until a local profile configuration exists", async () => {
  await withDatabase(async (db, productId) => {
    const product = { id: productId, inference: { profiles: [{
      id: "default-local", task: "llm", provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:1234/v1", model: "local-model"
    }] } };
    assert.equal((await loadInferenceProfiles(db, product))[0].id, "default-local");
    await saveInferenceProfile(db, productId, {
      id: "my-local", task: "llm", provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:1234/v1", model: "my-model", credentialRef: null
    }, { defaultProfiles: product.inference.profiles });
    assert.deepEqual((await loadInferenceProfiles(db, product)).map(profile => profile.id).sort(), ["default-local", "my-local"]);
  });
});

test("removes a profile and its encrypted credential together", async () => {
  await withDatabase(async (db, productId) => {
    const profile = await saveInferenceProfile(db, productId, {
      id: "remove-me", task: "llm", provider: "anthropic",
      baseUrl: "https://api.anthropic.com/v1", model: "claude-test", credentialRef: null,
      browserCredentialExposureAcknowledged: true
    }, { secret: "secret-to-remove" });
    assert.equal(await removeInferenceProfile(db, productId, profile.id), true);
    assert.equal(await credentialForProfile(db, productId, profile), "");
    assert.equal(await removeInferenceProfile(db, productId, profile.id), false);
  });
});

test("rejects insecure remote endpoints and malformed profiles", () => {
  assert.throws(() => normalizeInferenceProfile({
    id: "bad", task: "llm", provider: "openai-compatible",
    baseUrl: "http://api.example.com/v1", model: "m"
  }), /HTTPS/);
  assert.throws(() => normalizeInferenceProfile({
    id: "bad", task: "unknown", provider: "openai-compatible",
    baseUrl: "https://api.example.com/v1", model: "m"
  }), /Profil d'inférence invalide/);
});

test("loads local inference engines under globally machine-qualified ids", async () => {
  await withDatabase(async (db, productId) => {
    const machineId = "machine:" + "9".repeat(64);
    await saveInferenceProfile(db, productId, {
      id: "local-llm", task: "llm", provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:1234/v1", model: "qwen"
    }, { machineId });
    const catalog = await loadLocalInferenceEngineCatalog(db, { id: productId }, { machineId, observedAt: 123 });
    assert.equal(catalog.length, 1);
    assert.equal(catalog[0].engineId, "engine:" + machineId + ":local-llm");
    assert.equal(catalog[0].machineId, machineId);
    assert.equal(catalog[0].status, "configured");
  });
});
