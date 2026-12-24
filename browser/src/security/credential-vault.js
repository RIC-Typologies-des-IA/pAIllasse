import { addSetting, deleteSetting, getSetting, putSetting } from "../storage/indexeddb.js";

const KEY_ID = "security:credential-encryption-key:v1";
const PREEXISTING_KEY_ID = "credential-encryption-key-v1";
const CREDENTIAL_PREFIX = "credential:";
const ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,127}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error("Le chiffrement des secrets nécessite Web Crypto sur HTTPS ou localhost.");
  }
  return globalThis.crypto;
}

function recordId(credentialId) {
  if (typeof credentialId !== "string" || !ID_PATTERN.test(credentialId)) {
    throw new TypeError("Identifiant de credential invalide.");
  }
  return CREDENTIAL_PREFIX + credentialId;
}

async function encryptionKey(db, productId) {
  const stored = await getSetting(db, productId, KEY_ID);
  if (stored?.key) return stored.key;

  // Reuse a pre-existing non-exportable key when present.
  const legacy = await getSetting(db, productId, PREEXISTING_KEY_ID);
  if (legacy?.key) return legacy.key;

  const key = await cryptoApi().subtle.generateKey(
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
  try {
    await addSetting(db, productId, KEY_ID, { key, algorithm: "AES-GCM", version: 1 });
    return key;
  } catch (error) {
    const winner = await getSetting(db, productId, KEY_ID);
    if (winner?.key) return winner.key;
    throw error;
  }
}

async function encrypt(key, value) {
  const api = cryptoApi();
  const iv = api.getRandomValues(new Uint8Array(12));
  const ciphertext = await api.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(value));
  return {
    algorithm: "AES-GCM",
    version: 1,
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(ciphertext))
  };
}

async function decrypt(key, record) {
  if (!record || record.algorithm !== "AES-GCM" || record.version !== 1 ||
      !Array.isArray(record.iv) || !Array.isArray(record.ciphertext)) {
    throw new Error("Le format du secret chiffré est absent ou non pris en charge.");
  }
  try {
    const plaintext = await cryptoApi().subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(record.iv) },
      key,
      new Uint8Array(record.ciphertext)
    );
    return decoder.decode(plaintext);
  } catch {
    throw new Error("Impossible de déchiffrer ce secret avec la clé locale.");
  }
}

export async function saveCredential(db, productId, credentialId, secret) {
  const key = recordId(credentialId);
  if (typeof secret !== "string") throw new TypeError("Le secret doit être une chaîne.");
  if (!secret) {
    await deleteSetting(db, productId, key);
    return;
  }
  const cipherKey = await encryptionKey(db, productId);
  await putSetting(db, productId, key, await encrypt(cipherKey, secret));
}

export async function loadCredential(db, productId, credentialId) {
  const key = recordId(credentialId);
  const stored = await getSetting(db, productId, key);
  if (!stored) return "";
  const cipherKey = await getSetting(db, productId, KEY_ID);
  const preexisting = cipherKey?.key ? cipherKey : await getSetting(db, productId, PREEXISTING_KEY_ID);
  if (!preexisting?.key) throw new Error("La clé de chiffrement locale est absente ; le secret ne peut pas être déchiffré.");
  return decrypt(preexisting.key, stored);
}

export async function deleteCredential(db, productId, credentialId) {
  await deleteSetting(db, productId, recordId(credentialId));
}
