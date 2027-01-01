import { getSetting, putSetting } from "../storage/indexeddb.js";
import { normalizeApiBase } from "./http.js";
import { saveCredential, loadCredential, deleteCredential } from "../security/credential-vault.js";
import { inferenceEngineId } from "../identity/resource-ids.js";
import { localProfilesToEngineCatalog } from "./engine-catalog.js";

export const INFERENCE_PROFILES_KEY = "inference:profiles:v1";
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/;
const TASKS = new Set(["llm", "transcription", "scoring"]);
const PROVIDERS = new Set(["openai-compatible", "anthropic", "lemonade", "http-scoring"]);

export function normalizeInferenceProfile(value, { machineId = value?.machineId || null } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.id !== "string" || !ID_PATTERN.test(value.id) ||
      !TASKS.has(value.task) || !PROVIDERS.has(value.provider) ||
      typeof value.baseUrl !== "string" || typeof value.model !== "string" ||
      value.model.length > 512 ||
      (value.credentialRef !== null && value.credentialRef !== undefined &&
        (typeof value.credentialRef !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/.test(value.credentialRef)))) {
    throw new TypeError("Profil d'inférence invalide.");
  }
  return Object.freeze({
    id: value.id,
    label: typeof value.label === "string" ? value.label.slice(0, 100) : value.id,
    task: value.task,
    provider: value.provider,
    presetId: typeof value.presetId === "string" ? value.presetId : null,
    baseUrl: normalizeApiBase(value.baseUrl),
    model: value.model.trim(),
    credentialRef: value.credentialRef || null,
    browserCredentialExposureAcknowledged: value.browserCredentialExposureAcknowledged === true,
    ...(machineId ? { machineId, engineId: inferenceEngineId(machineId, value.id) } : {})
  });
}

export async function loadInferenceProfiles(db, product, { machineId = null } = {}) {
  const saved = await getSetting(db, product.id, INFERENCE_PROFILES_KEY);
  const source = Array.isArray(saved) ? saved : (product.inference?.profiles || []);
  const ids = new Set();
  return source.map(value => {
    const profile = normalizeInferenceProfile(value, { machineId: value.machineId || machineId });
    if (machineId && profile.machineId && profile.machineId !== machineId) return null;
    if (ids.has(profile.id)) throw new Error("Identifiant de profil d'inférence dupliqué : " + profile.id);
    ids.add(profile.id);
    return profile;
  }).filter(Boolean);
}

export async function saveInferenceProfile(db, productId, input, { secret = "", defaultProfiles = [], machineId = input?.machineId || null } = {}) {
  const stored = await getSetting(db, productId, INFERENCE_PROFILES_KEY);
  const current = Array.isArray(stored) ? stored : defaultProfiles;
  const profile = normalizeInferenceProfile(input, { machineId });
  let credentialRef = profile.credentialRef;
  if (secret && input?.browserCredentialExposureAcknowledged !== true) {
    throw new Error("Une confirmation explicite est requise avant de conserver une clé fournisseur dans le navigateur. Préférez une gateway personnelle.");
  }
  if (secret) {
    credentialRef = "provider-key:" + (profile.engineId || profile.id);
    await saveCredential(db, productId, credentialRef, secret);
  }
  const savedProfile = { ...profile, credentialRef };
  const next = [...current.filter(item => !(item.id === profile.id && (!machineId || !item.machineId || item.machineId === machineId))), savedProfile];
  await putSetting(db, productId, INFERENCE_PROFILES_KEY, next);
  return normalizeInferenceProfile(savedProfile);
}

export async function removeInferenceProfile(db, productId, profileId, { defaultProfiles = [], machineId = null } = {}) {
  const stored = await getSetting(db, productId, INFERENCE_PROFILES_KEY);
  const current = Array.isArray(stored) ? stored : defaultProfiles;
  const target = current.find(item => item.id === profileId && (!machineId || !item.machineId || item.machineId === machineId));
  if (!target) return false;
  await putSetting(db, productId, INFERENCE_PROFILES_KEY, current.filter(item => !(item.id === profileId && (!machineId || !item.machineId || item.machineId === machineId))));
  if (target.credentialRef) await deleteCredential(db, productId, target.credentialRef);
  return true;
}

export async function revokeInferenceProfileBrowserCredentialConsent(db, productId, profileId, {
  defaultProfiles = [], machineId = null
} = {}) {
  const stored = await getSetting(db, productId, INFERENCE_PROFILES_KEY);
  const current = Array.isArray(stored) ? stored : defaultProfiles;
  const target = current.find(item => item.id === profileId &&
    (!machineId || !item.machineId || item.machineId === machineId));
  if (!target || target.browserCredentialExposureAcknowledged !== true) return false;
  const next = current.map(item => item === target
    ? { ...item, browserCredentialExposureAcknowledged: false }
    : item);
  await putSetting(db, productId, INFERENCE_PROFILES_KEY, next);
  return normalizeInferenceProfile({ ...target, browserCredentialExposureAcknowledged: false }, { machineId });
}

export async function credentialForProfile(db, productId, profile) {
  if (!profile?.credentialRef) return "";
  if (profile.browserCredentialExposureAcknowledged !== true) {
    throw new Error("Accès au credential direct refusé sans confirmation explicite de son exposition au navigateur.");
  }
  return loadCredential(db, productId, profile.credentialRef);
}

export async function loadLocalInferenceEngineCatalog(db, product, { machineId, observedAt = Date.now() } = {}) {
  if (typeof machineId !== "string" || !/^machine:[a-f0-9]{64}$/.test(machineId)) {
    throw new TypeError("Une identité de machine est requise pour construire le catalogue local des moteurs.");
  }
  const profiles = await loadInferenceProfiles(db, product, { machineId });
  return localProfilesToEngineCatalog(profiles, machineId, { observedAt });
}
