import { addSetting, getSetting, putSetting } from "../storage/indexeddb.js";
import { saveCredential, loadCredential, deleteCredential } from "../security/credential-vault.js";

const PARTICIPANT_ID = "identity:participant:v1";
const PROJECT_ID_PREFIX = "identity:project:";
const PROJECT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const SESSION_KEY_PATTERN = /^[0-9a-f]{64}$/i;
const encoder = new TextEncoder();

function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error("Les identités cryptographiques nécessitent Web Crypto sur HTTPS ou localhost.");
  }
  return globalThis.crypto;
}

function randomId() {
  if (typeof globalThis.crypto.randomUUID !== "function") throw new Error("crypto.randomUUID est requis.");
  return globalThis.crypto.randomUUID();
}

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Une valeur signée doit être un nombre fini.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (isRecord(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new TypeError("Le contenu signé doit être un objet JSON simple.");
}

export function isValidPublicKeyJwk(value) {
  return isRecord(value) && value.kty === "EC" && value.crv === "P-256" &&
    typeof value.x === "string" && value.x.length > 0 &&
    typeof value.y === "string" && value.y.length > 0 &&
    !Object.hasOwn(value, "d");
}

export async function participantIdentityId(publicKey) {
  if (!isValidPublicKeyJwk(publicKey)) throw new TypeError("Clé publique participante invalide.");
  const digest = await cryptoApi().subtle.digest("SHA-256", encoder.encode(canonicalJson(publicKey)));
  const fingerprint = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return "participant:" + fingerprint;
}

export async function renameParticipantIdentity(database, productId, displayName, { authorize } = {}) {
  if (typeof authorize !== "function" || await authorize({ productId, action: "rename-participant-identity" }) !== true) {
    throw new Error("Une authentification confirmée est requise pour nommer cette identité.");
  }
  if (typeof displayName !== "string" || !displayName.trim() || displayName.trim().length > 80) {
    throw new TypeError("Le nom d'identité doit contenir entre 1 et 80 caractères.");
  }
  const record = await getSetting(database, productId, PARTICIPANT_ID);
  if (!record) throw new Error("Aucune identité participante locale à nommer.");
  const updated = { ...record, displayName: displayName.trim(), renamedAt: Date.now(),
    identityId: await participantIdentityId(record.publicKey) };
  await putSetting(database, productId, PARTICIPANT_ID, updated);
  return Object.freeze(updated);
}

export function publicKeysEqual(left, right) {
  return isValidPublicKeyJwk(left) && isValidPublicKeyJwk(right) &&
    left.kty === right.kty && left.crv === right.crv && left.x === right.x && left.y === right.y;
}

function toBase64Url(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("Signature base64url invalide.");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function generateIdentityMaterial() {
  const pair = await cryptoApi().subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]
  );
  const publicKey = await cryptoApi().subtle.exportKey("jwk", pair.publicKey);
  const privateJwk = await cryptoApi().subtle.exportKey("jwk", pair.privateKey);
  const privateKey = await cryptoApi().subtle.importKey(
    "jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );
  if (!isValidPublicKeyJwk(publicKey) || privateKey.extractable !== false) {
    throw new Error("Le navigateur n'a pas produit une identité ECDSA locale non exportable.");
  }
  return { publicKey, privateKey, privateJwkJson: JSON.stringify(privateJwk) };
}

function validateIdentityRecord(record, kind, projectId = null) {
  if (!record || record.version !== 1 || record.kind !== kind ||
      (projectId !== null && record.projectId !== projectId) ||
      !isValidPublicKeyJwk(record.publicKey) ||
      typeof record.privateKeyCredentialId !== "string" ||
      !record.privateKeyCredentialId.startsWith("identity-key:")) {
    throw new Error("L'identité locale est absente, incompatible ou invalide.");
  }
  return record;
}

async function hydrateIdentity(database, productId, record, kind, projectId = null) {
  validateIdentityRecord(record, kind, projectId);
  const serializedPrivateKey = await loadCredential(database, productId, record.privateKeyCredentialId);
  if (!serializedPrivateKey) throw new Error("La clé privée chiffrée de cette identité est absente.");
  let privateJwk;
  try { privateJwk = JSON.parse(serializedPrivateKey); }
  catch { throw new Error("La clé privée chiffrée de cette identité est invalide."); }
  const privateKey = await cryptoApi().subtle.importKey(
    "jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );
  const challenge = { purpose: "identity-key-check", nonce: randomId() };
  const signature = await signCanonicalPayload(privateKey, challenge);
  if (!await verifyCanonicalPayload(record.publicKey, challenge, signature)) {
    throw new Error("La clé privée locale ne correspond pas à la clé publique de l'identité.");
  }
  return { ...record, identityId: await participantIdentityId(record.publicKey), privateKey };
}

async function createOrLoadIdentity(database, productId, id, kind, projectId = null) {
  const existing = await getSetting(database, productId, id);
  if (existing) return hydrateIdentity(database, productId, existing, kind, projectId);

  const material = await generateIdentityMaterial();
  const privateKeyCredentialId = "identity-key:" + kind + ":" + randomId();
  await saveCredential(database, productId, privateKeyCredentialId, material.privateJwkJson);
  material.privateJwkJson = "";
  const record = {
    id, kind, projectId, version: 1,
    publicKey: material.publicKey,
    identityId: await participantIdentityId(material.publicKey),
    privateKeyCredentialId,
    createdAt: Date.now()
  };
  try {
    await addSetting(database, productId, id, record, { projectId });
    return { ...record, privateKey: material.privateKey };
  } catch (error) {
    await deleteCredential(database, productId, privateKeyCredentialId);
    const winner = await getSetting(database, productId, id);
    if (winner) return hydrateIdentity(database, productId, winner, kind, projectId);
    throw error;
  }
}

export function createLocalParticipantIdentity(database, productId) {
  return createOrLoadIdentity(database, productId, PARTICIPANT_ID, "participant");
}

export async function loadLocalParticipantIdentity(database, productId) {
  const record = await getSetting(database, productId, PARTICIPANT_ID);
  return record ? hydrateIdentity(database, productId, record, "participant") : null;
}

export function createProjectIdentity(database, productId, projectId) {
  if (typeof projectId !== "string" || !PROJECT_ID_PATTERN.test(projectId)) {
    throw new TypeError("Identifiant de projet invalide pour son identité cryptographique.");
  }
  return createOrLoadIdentity(database, productId, PROJECT_ID_PREFIX + projectId, "project-owner", projectId);
}

export async function loadProjectIdentity(database, productId, projectId) {
  if (typeof projectId !== "string" || !PROJECT_ID_PATTERN.test(projectId)) {
    throw new TypeError("Identifiant de projet invalide pour son identité cryptographique.");
  }
  const record = await getSetting(database, productId, PROJECT_ID_PREFIX + projectId);
  return record ? hydrateIdentity(database, productId, record, "project-owner", projectId) : null;
}

export async function signCanonicalPayload(privateKey, payload) {
  if (privateKey?.algorithm?.name !== "ECDSA" || !privateKey.usages?.includes("sign")) {
    throw new TypeError("Clé privée ECDSA de signature invalide.");
  }
  const signature = await cryptoApi().subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, privateKey, encoder.encode(canonicalJson(payload))
  );
  return toBase64Url(new Uint8Array(signature));
}

export async function verifyCanonicalPayload(publicKeyJwk, payload, signature) {
  if (!isValidPublicKeyJwk(publicKeyJwk)) return false;
  try {
    const publicKey = await cryptoApi().subtle.importKey(
      "jwk", publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]
    );
    return await cryptoApi().subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, publicKey,
      fromBase64Url(signature), encoder.encode(canonicalJson(payload))
    );
  } catch {
    return false;
  }
}

export async function createSessionIdentityProof({
  identity, projectId, sessionPublicKey, signalingSessionId, now = Date.now()
} = {}) {
  if (!identity?.privateKey || !isValidPublicKeyJwk(identity.publicKey)) {
    throw new TypeError("Une identité participante locale est requise.");
  }
  if (typeof projectId !== "string" || !PROJECT_ID_PATTERN.test(projectId) ||
      typeof sessionPublicKey !== "string" || !SESSION_KEY_PATTERN.test(sessionPublicKey) ||
      typeof signalingSessionId !== "string" || signalingSessionId.length < 1 ||
      signalingSessionId.length > 64 || !Number.isSafeInteger(now)) {
    throw new TypeError("Contexte de preuve de session invalide.");
  }
  const proof = {
    version: 1, projectId, sessionPublicKey, signalingSessionId,
    nonce: randomId(), issuedAt: now
  };
  return {
    identityPublicKey: identity.publicKey,
    proof,
    signature: await signCanonicalPayload(identity.privateKey, proof)
  };
}

export async function verifySessionIdentityProof(identityProof, {
  projectId, sessionPublicKey, signalingSessionId,
  now = Date.now(), maxAgeMs = 5 * 60 * 1000, maxFutureSkewMs = 30 * 1000
} = {}) {
  const proof = identityProof?.proof;
  if (!identityProof || !isValidPublicKeyJwk(identityProof.identityPublicKey) ||
      !isRecord(proof) || proof.version !== 1 ||
      proof.projectId !== projectId || proof.sessionPublicKey !== sessionPublicKey ||
      proof.signalingSessionId !== signalingSessionId ||
      typeof proof.nonce !== "string" || proof.nonce.length < 16 ||
      !Number.isSafeInteger(proof.issuedAt) ||
      proof.issuedAt > now + maxFutureSkewMs || now - proof.issuedAt > maxAgeMs) {
    return { valid: false, reason: "invalid-session-proof" };
  }
  const valid = await verifyCanonicalPayload(identityProof.identityPublicKey, proof, identityProof.signature);
  return valid
    ? { valid: true, identityPublicKey: identityProof.identityPublicKey, proof }
    : { valid: false, reason: "invalid-session-signature" };
}
