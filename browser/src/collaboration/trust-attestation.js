import { addOperation, listOperations } from "../storage/indexeddb.js";
import {
  isValidPublicKeyJwk, publicKeysEqual,
  signCanonicalPayload, verifyCanonicalPayload
} from "./identity-vault.js";

const METHODS = new Set([
  "in-person-qr", "video-call", "independent-channel",
  "pre-exchanged-fingerprint", "organizational-attestation", "webauthn"
]);
const PROJECT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const SESSION_KEY_PATTERN = /^[0-9a-f]{64}$/i;
const MAX_METHOD_DETAIL_LENGTH = 512;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireTimestamp(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(label + " invalide.");
}

function validateMethod(method, detail = "") {
  if (!METHODS.has(method)) throw new TypeError("Méthode de vérification non prise en charge.");
  if (typeof detail !== "string" || detail.length > MAX_METHOD_DETAIL_LENGTH) {
    throw new TypeError("Détail de méthode invalide.");
  }
}

function ownerIdentityMatches(identity, projectId) {
  return identity?.kind === "project-owner" && identity.projectId === projectId &&
    identity.privateKey?.algorithm?.name === "ECDSA" &&
    identity.privateKey?.usages?.includes("sign") &&
    isValidPublicKeyJwk(identity.publicKey);
}

/**
 * Create a human/organizational trust attestation after an out-of-band
 * verification ceremony. This record never grants project permissions.
 */
export async function issueTrustAttestation({
  projectIdentity, projectId, subjectPublicKey, devicePublicKey = null,
  method, methodDetail = "", challenge, scope = "project",
  expiresAt, now = Date.now()
} = {}) {
  requireTimestamp(now, "Horodatage");
  requireTimestamp(expiresAt, "Expiration");
  if (expiresAt <= now) throw new TypeError("L'attestation doit expirer dans le futur.");
  if (!ownerIdentityMatches(projectIdentity, projectId) ||
      !PROJECT_ID_PATTERN.test(projectId)) {
    throw new TypeError("Identité propriétaire ou projet invalide.");
  }
  if (!isValidPublicKeyJwk(subjectPublicKey) ||
      (devicePublicKey !== null && !isValidPublicKeyJwk(devicePublicKey))) {
    throw new TypeError("Clé publique du sujet ou de l'appareil invalide.");
  }
  validateMethod(method, methodDetail);
  if (!isRecord(challenge) || challenge.version !== 1 ||
      challenge.projectId !== projectId ||
      typeof challenge.nonce !== "string" || challenge.nonce.length < 16 ||
      typeof challenge.sessionPublicKey !== "string" ||
      !SESSION_KEY_PATTERN.test(challenge.sessionPublicKey) ||
      !Number.isSafeInteger(challenge.issuedAt) ||
      challenge.issuedAt > now || now - challenge.issuedAt > 5 * 60 * 1000) {
    throw new TypeError("Le défi de vérification doit être frais et lié à la session.");
  }
  if (scope !== "project" && scope !== "device") {
    throw new TypeError("Portée d'attestation invalide.");
  }
  if (scope === "device" && devicePublicKey === null) {
    throw new TypeError("Une attestation d'appareil doit désigner sa clé.");
  }
  const payload = {
    version: 1,
    kind: "trust-attestation",
    attestationId: globalThis.crypto.randomUUID(),
    projectId,
    subjectPublicKey,
    devicePublicKey,
    method,
    methodDetail,
    scope,
    challenge: {
      version: challenge.version,
      projectId: challenge.projectId,
      nonce: challenge.nonce,
      sessionPublicKey: challenge.sessionPublicKey,
      issuedAt: challenge.issuedAt
    },
    issuerPublicKey: projectIdentity.publicKey,
    issuedAt: now,
    expiresAt
  };
  return { ...payload, signature: await signCanonicalPayload(projectIdentity.privateKey, payload) };
}

export async function verifyTrustAttestation(attestation, {
  projectId, ownerPublicKey, subjectPublicKey = null,
  sessionPublicKey = null, now = Date.now(), maxFutureSkewMs = 30_000
} = {}) {
  try {
    requireTimestamp(now, "Horodatage");
    if (typeof projectId !== "string" || !PROJECT_ID_PATTERN.test(projectId)) {
      return { valid: false, reason: "invalid-project-id" };
    }
    if (typeof sessionPublicKey !== "string" || !SESSION_KEY_PATTERN.test(sessionPublicKey)) {
      return { valid: false, reason: "session-key-required" };
    }
    if (!Number.isSafeInteger(maxFutureSkewMs) || maxFutureSkewMs < 0 || maxFutureSkewMs > 5 * 60 * 1000) {
      return { valid: false, reason: "invalid-clock-skew" };
    }
    if (!isRecord(attestation) || attestation.version !== 1 ||
        attestation.kind !== "trust-attestation" ||
        typeof attestation.attestationId !== "string" || !attestation.attestationId ||
        attestation.projectId !== projectId ||
        !isValidPublicKeyJwk(attestation.subjectPublicKey) ||
        !isValidPublicKeyJwk(ownerPublicKey) ||
        !publicKeysEqual(attestation.issuerPublicKey, ownerPublicKey) ||
        (subjectPublicKey && !publicKeysEqual(attestation.subjectPublicKey, subjectPublicKey)) ||
        (attestation.devicePublicKey !== null && !isValidPublicKeyJwk(attestation.devicePublicKey)) ||
        !Number.isSafeInteger(attestation.issuedAt) ||
        attestation.issuedAt > now + maxFutureSkewMs ||
        !Number.isSafeInteger(attestation.expiresAt) ||
        attestation.expiresAt <= now || attestation.expiresAt <= attestation.issuedAt ||
        !isRecord(attestation.challenge) ||
        attestation.challenge.version !== 1 ||
        attestation.challenge.projectId !== projectId ||
        typeof attestation.challenge.nonce !== "string" ||
        attestation.challenge.nonce.length < 16 ||
        typeof attestation.challenge.sessionPublicKey !== "string" ||
        !SESSION_KEY_PATTERN.test(attestation.challenge.sessionPublicKey) ||
        !Number.isSafeInteger(attestation.challenge.issuedAt) ||
        attestation.challenge.issuedAt > attestation.issuedAt ||
        attestation.issuedAt - attestation.challenge.issuedAt > 5 * 60 * 1000) {
      return { valid: false, reason: "invalid-attestation-fields" };
    }
    validateMethod(attestation.method, attestation.methodDetail);
    if (attestation.scope !== "project" && attestation.scope !== "device") {
      return { valid: false, reason: "invalid-attestation-scope" };
    }
    if (attestation.scope === "device" && !attestation.devicePublicKey) {
      return { valid: false, reason: "missing-device-key" };
    }
    if (attestation.challenge.sessionPublicKey !== sessionPublicKey) {
      return { valid: false, reason: "session-key-mismatch" };
    }
    const { signature, ...payload } = attestation;
    if (!await verifyCanonicalPayload(ownerPublicKey, payload, signature)) {
      return { valid: false, reason: "invalid-attestation-signature" };
    }
    return {
      valid: true,
      attestationId: attestation.attestationId,
      subjectPublicKey: attestation.subjectPublicKey,
      devicePublicKey: attestation.devicePublicKey,
      method: attestation.method,
      scope: attestation.scope,
      expiresAt: attestation.expiresAt
    };
  } catch {
    return { valid: false, reason: "invalid-attestation" };
  }
}

export async function saveTrustAttestation(database, productId, attestation) {
  if (!attestation || attestation.kind !== "trust-attestation" ||
      typeof attestation.attestationId !== "string") {
    throw new TypeError("Attestation de confiance invalide.");
  }
  const operation = {
    opId: "trust:attestation:" + attestation.attestationId,
    projectId: attestation.projectId,
    createdAt: attestation.issuedAt,
    type: "trust.attestation",
    version: 1,
    record: attestation
  };
  try {
    await addOperation(database, productId, operation);
    return true;
  } catch (error) {
    const existing = (await listOperations(database, productId, attestation.projectId))
      .find(item => item?.opId === operation.opId);
    if (existing && JSON.stringify(existing.record) === JSON.stringify(attestation)) return false;
    throw new Error("Conflit lors de l'enregistrement de l'attestation de confiance.", { cause: error });
  }
}

export async function listTrustAttestations(database, productId, projectId) {
  const operations = await listOperations(database, productId, projectId);
  return operations
    .filter(item => item?.type === "trust.attestation" &&
      item.record?.kind === "trust-attestation" &&
      item.record.projectId === projectId)
    .map(item => item.record);
}
