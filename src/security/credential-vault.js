import { add, get, getAll, put, remove } from "../storage/indexeddb.js";

const KEY_ID = "security:credential-encryption-key:v1";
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

async function encryptionKey(database) {
  const stored = await get(database, "settings", KEY_ID);
  if (stored?.key) return stored.key;
  const key = await cryptoApi().subtle.generateKey(
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
  try {
    await add(database, "settings", { id: KEY_ID, key, algorithm: "AES-GCM", version: 1 });
    return key;
  } catch (error) {
    // Another tab may have created the key between our read and insert.
    const winner = await get(database, "settings", KEY_ID);
    if (winner?.key) return winner.key;
    throw error;
  }
}

async function encryptWithKey(key, value) {
  const api = cryptoApi();
  const iv = api.getRandomValues(new Uint8Array(12));
  const ciphertext = await api.subtle.encrypt(
    { name: "AES-GCM", iv }, key, encoder.encode(value)
  );
  return {
    algorithm: "AES-GCM",
    version: 1,
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(ciphertext))
  };
}

async function decryptWithKey(key, record) {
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

function credentialRecordId(credentialId) {
  if (typeof credentialId !== "string" || !ID_PATTERN.test(credentialId)) {
    throw new TypeError("Identifiant de credential invalide.");
  }
  return CREDENTIAL_PREFIX + credentialId;
}

export async function saveCredential(database, credentialId, secret) {
  const id = credentialRecordId(credentialId);
  if (typeof secret !== "string") throw new TypeError("Le secret doit être une chaîne.");
  if (!secret) {
    await remove(database, "settings", id);
    return;
  }
  const key = await encryptionKey(database);
  const encrypted = await encryptWithKey(key, secret);
  await put(database, "settings", { id, encrypted, updatedAt: new Date().toISOString() });
}

export async function loadCredential(database, credentialId) {
  const id = credentialRecordId(credentialId);
  const record = await get(database, "settings", id);
  if (!record) return "";
  const storedKey = await get(database, "settings", KEY_ID);
  if (!storedKey?.key) throw new Error("La clé de chiffrement locale est absente ; le secret ne peut pas être déchiffré.");
  return decryptWithKey(storedKey.key, record.encrypted);
}

export async function listCredentialIds(database) {
  const records = await getAll(database, "settings");
  return records
    .map(record => record?.id)
    .filter(id => typeof id === "string" && id.startsWith(CREDENTIAL_PREFIX))
    .map(id => id.slice(CREDENTIAL_PREFIX.length))
    .sort();
}

export async function deleteCredential(database, credentialId) {
  await remove(database, "settings", credentialRecordId(credentialId));
}

export async function migrateLegacyCredentialVault(legacyDatabase, productDatabase) {
  const legacyKey = await get(legacyDatabase, "settings", "credential-encryption-key-v1");
  const legacyVault = await get(legacyDatabase, "settings", "credential-vault-v1");
  if (!legacyKey?.key || !legacyVault) return { migrated: [], skipped: [] };

  const currentKey = await encryptionKey(productDatabase);
  const migrated = [], skipped = [];
  for (const field of ["text", "audio", "scoring"]) {
    const encrypted = legacyVault[field];
    if (!encrypted) continue;
    const id = credentialRecordId(field);
    if (await get(productDatabase, "settings", id)) {
      skipped.push(field);
      continue;
    }
    const plaintext = await decryptWithKey(legacyKey.key, encrypted);
    const reencrypted = await encryptWithKey(currentKey, plaintext);
    await put(productDatabase, "settings", { id, encrypted: reencrypted, updatedAt: new Date().toISOString() });
    migrated.push(field);
  }
  return { migrated, skipped };
}
