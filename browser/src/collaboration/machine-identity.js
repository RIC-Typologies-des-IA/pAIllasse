import { addSetting, getSetting, putSetting } from "../storage/indexeddb.js";
import { canonicalJson, signCanonicalPayload, verifyCanonicalPayload, isValidPublicKeyJwk, participantIdentityId } from "./identity-vault.js";
export { machineResourceId, inferenceEngineId } from "../identity/resource-ids.js";

const MACHINE_KEY = "identity:machine:v1";
const LINK_REQUEST_KEY = "identity:machine-link:pending:v1";
const LINKED_IDENTITY_KEY = "identity:participant:linked:v1";
const encoder = new TextEncoder();

function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues || !globalThis.crypto?.randomUUID) {
    throw new Error("L'identité de machine nécessite Web Crypto sur HTTPS ou localhost.");
  }
  return globalThis.crypto;
}

function requireMachine(machine) {
  if (!machine || machine.kind !== "machine" || typeof machine.machineId !== "string" ||
      !/^machine:[a-f0-9]{64}$/.test(machine.machineId) || !isValidPublicKeyJwk(machine.publicKey) ||
      !machine.privateKey || machine.privateKey.algorithm?.name !== "ECDSA") {
    throw new TypeError("Identité cryptographique de machine invalide.");
  }
  return machine;
}

async function fingerprint(publicKey) {
  const bytes = encoder.encode(canonicalJson(publicKey));
  const digest = await cryptoApi().subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function machineIdForPublicKey(publicKey) {
  if (!isValidPublicKeyJwk(publicKey)) throw new TypeError("Clé publique de machine invalide.");
  return "machine:" + await fingerprint(publicKey);
}

export async function ensureMachineIdentity(db, productId) {
  if (typeof productId !== "string" || !productId.trim()) throw new TypeError("productId requis.");
  const existing = await getSetting(db, productId, MACHINE_KEY);
  if (existing) {
    const expectedId = await machineIdForPublicKey(existing.publicKey);
    if (existing.machineId !== expectedId || existing.version !== 1 || !existing.privateKey ||
        existing.privateKey.algorithm?.name !== "ECDSA") throw new Error("Identité de machine locale incohérente.");
    const challenge = { purpose: "machine-key-check", nonce: cryptoApi().randomUUID() };
    const signature = await signCanonicalPayload(existing.privateKey, challenge);
    if (!await verifyCanonicalPayload(existing.publicKey, challenge, signature)) {
      throw new Error("La clé privée locale ne correspond pas à l'identité publique de cette machine.");
    }
    return Object.freeze(existing);
  }
  const pair = await cryptoApi().subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]
  );
  const publicKey = await cryptoApi().subtle.exportKey("jwk", pair.publicKey);
  const record = {
    version: 1, kind: "machine", machineId: await machineIdForPublicKey(publicKey),
    publicKey, privateKey: pair.privateKey, displayName: null, createdAt: Date.now()
  };
  try {
    await addSetting(db, productId, MACHINE_KEY, record);
    return Object.freeze(record);
  } catch (error) {
    const winner = await getSetting(db, productId, MACHINE_KEY);
    if (winner) return ensureMachineIdentity(db, productId);
    throw error;
  }
}

export async function renameMachine(db, productId, machineId, displayName, { authorize } = {}) {
  if (typeof authorize !== "function" || await authorize({ productId, machineId, action: "rename-machine" }) !== true) {
    throw new Error("Une authentification confirmée est requise pour nommer cette machine.");
  }
  const machine = requireMachine(await ensureMachineIdentity(db, productId));
  if (machine.machineId !== machineId) throw new Error("La machine demandée ne correspond pas à cette instance.");
  if (typeof displayName !== "string" || !displayName.trim() || displayName.trim().length > 80) {
    throw new TypeError("Le nom de machine doit contenir entre 1 et 80 caractères.");
  }
  const updated = { ...machine, displayName: displayName.trim(), renamedAt: Date.now() };
  await putSetting(db, productId, MACHINE_KEY, updated);
  return Object.freeze(updated);
}

export function encodeMachineLinkPayload(payload) {
  const envelope = payload?.certificate && typeof payload.signature === "string"
    ? { protocol: "paillasse-machine-link", version: 1, type: "signed-certificate",
        certificate: payload.certificate, signature: payload.signature }
    : payload;
  if (!envelope || envelope.protocol !== "paillasse-machine-link" || envelope.version !== 1 ||
      !["request", "certificate", "signed-certificate"].includes(envelope.type)) {
    throw new TypeError("Payload de liaison de machine non pris en charge.");
  }
  const serialized = canonicalJson(envelope);
  if (serialized.length > 16_384) throw new RangeError("Payload de liaison trop volumineux pour un échange QR.");
  return serialized;
}

export function decodeMachineLinkPayload(serialized) {
  if (typeof serialized !== "string" || !serialized.trim() || serialized.length > 16_384) {
    throw new TypeError("Texte de liaison de machine invalide.");
  }
  let payload;
  try { payload = JSON.parse(serialized); }
  catch { throw new TypeError("Le payload de liaison n'est pas un JSON valide."); }
  if (!payload || Array.isArray(payload) || payload.protocol !== "paillasse-machine-link" ||
      payload.version !== 1 || !["request", "certificate", "signed-certificate"].includes(payload.type)) {
    throw new TypeError("Type de payload de liaison inconnu.");
  }
  if (payload.type === "signed-certificate") {
    if (!payload.certificate || payload.certificate.protocol !== "paillasse-machine-link" ||
        payload.certificate.type !== "certificate" || typeof payload.signature !== "string") {
      throw new TypeError("Enveloppe de certificat signé invalide.");
    }
    return Object.freeze({ certificate: Object.freeze(payload.certificate), signature: payload.signature });
  }
  return Object.freeze(payload);
}

export async function createMachineLinkRequest(db, productId, machine, { now = Date.now(), ttlMs = 5 * 60 * 1000 } = {}) {
  requireMachine(machine);
  if (machine.machineId !== await machineIdForPublicKey(machine.publicKey)) throw new Error("Identifiant de machine incohérent.");
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > 10 * 60 * 1000) {
    throw new TypeError("Durée de demande de liaison invalide.");
  }
  const request = Object.freeze({
    protocol: "paillasse-machine-link", version: 1, type: "request",
    machineId: machine.machineId, machinePublicKey: machine.publicKey,
    nonce: cryptoApi().randomUUID(), issuedAt: now, expiresAt: now + ttlMs
  });
  await putSetting(db, productId, LINK_REQUEST_KEY, request);
  return request;
}

export async function approveMachineLinkRequest(identity, request, { now = Date.now() } = {}) {
  if (!identity?.privateKey || !isValidPublicKeyJwk(identity.publicKey)) {
    throw new TypeError("Identité participante autorisée requise pour approuver une machine.");
  }
  if (!request || request.protocol !== "paillasse-machine-link" || request.version !== 1 ||
      request.type !== "request" || !isValidPublicKeyJwk(request.machinePublicKey) ||
      request.machineId !== await machineIdForPublicKey(request.machinePublicKey) ||
      typeof request.nonce !== "string" || request.nonce.length < 16 ||
      !Number.isSafeInteger(request.issuedAt) || !Number.isSafeInteger(request.expiresAt) ||
      request.issuedAt > now + 30_000 || request.expiresAt < now || request.expiresAt - request.issuedAt > 10 * 60 * 1000) {
    throw new Error("Demande de liaison de machine invalide ou expirée.");
  }
  const identityId = await participantIdentityId(identity.publicKey);
  const certificate = {
    protocol: "paillasse-machine-link", version: 1, type: "certificate",
    identityId, identityPublicKey: identity.publicKey, identityDisplayName: identity.displayName || null,
    machineId: request.machineId, machinePublicKey: request.machinePublicKey,
    requestNonce: request.nonce, issuedAt: now
  };
  return Object.freeze({ certificate, signature: await signCanonicalPayload(identity.privateKey, certificate) });
}

export async function acceptMachineLinkCertificate(db, productId, machine, signedCertificate) {
  requireMachine(machine);
  const pending = await getSetting(db, productId, LINK_REQUEST_KEY);
  const certificate = signedCertificate?.certificate;
  if (!pending || !certificate || certificate.protocol !== "paillasse-machine-link" ||
      certificate.version !== 1 || certificate.type !== "certificate" ||
      certificate.machineId !== machine.machineId ||
      certificate.machineId !== await machineIdForPublicKey(machine.publicKey) ||
      certificate.requestNonce !== pending.nonce ||
      certificate.machineId !== pending.machineId ||
      !isValidPublicKeyJwk(certificate.machinePublicKey) ||
      canonicalJson(certificate.machinePublicKey) !== canonicalJson(machine.publicKey) ||
      typeof certificate.identityId !== "string" ||
      certificate.identityId !== await participantIdentityId(certificate.identityPublicKey) ||
      !certificate.identityId.startsWith("participant:") ||
      !Number.isSafeInteger(certificate.issuedAt) || certificate.issuedAt < pending.issuedAt ||
      certificate.issuedAt > pending.expiresAt || Date.now() > pending.expiresAt) {
    throw new Error("Certificat de liaison non applicable à cette demande de machine.");
  }
  if (!await verifyCanonicalPayload(certificate.identityPublicKey, certificate, signedCertificate.signature)) {
    throw new Error("Signature de l'identité participante invalide.");
  }
  const linked = {
    version: 1, identityId: certificate.identityId,
    identityPublicKey: certificate.identityPublicKey,
    displayName: typeof certificate.identityDisplayName === "string" ? certificate.identityDisplayName : null,
    machineId: machine.machineId, certificate, signature: signedCertificate.signature,
    linkedAt: Date.now()
  };
  await putSetting(db, productId, LINKED_IDENTITY_KEY, linked);
  await putSetting(db, productId, LINK_REQUEST_KEY, null);
  return Object.freeze(linked);
}

export async function loadLinkedParticipantIdentity(db, productId) {
  const linked = await getSetting(db, productId, LINKED_IDENTITY_KEY);
  if (!linked) return null;
  const machine = requireMachine(await ensureMachineIdentity(db, productId));
  const certificate = linked.certificate;
  if (linked.machineId !== machine.machineId || certificate?.machineId !== machine.machineId ||
      linked.identityId !== certificate?.identityId ||
      canonicalJson(linked.identityPublicKey) !== canonicalJson(certificate.identityPublicKey) ||
      linked.identityId !== await participantIdentityId(certificate.identityPublicKey) ||
      !await verifyCanonicalPayload(certificate.identityPublicKey, certificate, linked.signature)) {
    throw new Error("Le rattachement de cette machine à l'identité participante est invalide.");
  }
  return Object.freeze(linked);
}

export async function createMachineIdentityProof(machine, linkedIdentity, payload) {
  requireMachine(machine);
  if (machine.machineId !== await machineIdForPublicKey(machine.publicKey)) throw new Error("Identifiant de machine incohérent.");
  if (!linkedIdentity || linkedIdentity.machineId !== machine.machineId ||
      linkedIdentity.identityId !== linkedIdentity.certificate?.identityId ||
      linkedIdentity.certificate?.machineId !== machine.machineId ||
      canonicalJson(linkedIdentity.identityPublicKey) !== canonicalJson(linkedIdentity.certificate?.identityPublicKey) ||
      linkedIdentity.identityId !== await participantIdentityId(linkedIdentity.identityPublicKey) ||
      !await verifyCanonicalPayload(linkedIdentity.identityPublicKey, linkedIdentity.certificate, linkedIdentity.signature)) {
    throw new Error("Certificat de rattachement de la machine invalide.");
  }
  const signedPayload = {
    protocol: "paillasse-machine-proof", version: 1,
    identityId: linkedIdentity.identityId, machineId: machine.machineId, payload
  };
  return Object.freeze({
    identityId: linkedIdentity.identityId, machineId: machine.machineId,
    certificate: linkedIdentity.certificate, certificateSignature: linkedIdentity.signature,
    payload: signedPayload,
    signature: await signCanonicalPayload(machine.privateKey, signedPayload)
  });
}

export async function verifyMachineIdentityProof(proof) {
  const certificate = proof?.certificate;
  if (!proof?.payload || proof.payload.protocol !== "paillasse-machine-proof" || proof.payload.version !== 1 ||
      !certificate || certificate.protocol !== "paillasse-machine-link" ||
      certificate.machineId !== proof.machineId || certificate.identityId !== proof.identityId ||
      certificate.machineId !== await machineIdForPublicKey(certificate.machinePublicKey) ||
      certificate.identityId !== await participantIdentityId(certificate.identityPublicKey) ||
      proof.payload?.identityId !== proof.identityId || proof.payload?.machineId !== proof.machineId ||
      !await verifyCanonicalPayload(certificate.identityPublicKey, certificate, proof.certificateSignature)) return false;
  return verifyCanonicalPayload(certificate.machinePublicKey, proof.payload, proof.signature);
}
