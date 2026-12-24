import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

const encoder = new TextEncoder();
const PUBKEY = /^[0-9a-f]{64}$/i;
const HASH = /^[0-9a-f]{64}$/i;

export function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeBase64Url(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export function bytesToHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(value) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(String(value))) throw new Error("Valeur hexadécimale invalide.");
  return Uint8Array.from(String(value).match(/.{2}/g), byte => parseInt(byte, 16));
}

export function generateNostrIdentity() {
  const secretKey = generateSecretKey();
  return { secretKey, publicKey: getPublicKey(secretKey) };
}

export function validateRelayUrls(relays) {
  if (!Array.isArray(relays) || relays.length < 1 || relays.length > 20) throw new Error("Une invitation doit référencer entre 1 et 20 relais Nostr.");
  const normalized = relays.map(value => {
    const url = new URL(value);
    if (url.protocol !== "wss:" || url.username || url.password || url.search || url.hash) throw new Error("Relais Nostr non autorisé : " + value);
    return url.href.replace(/\/$/, "");
  });
  if (new Set(normalized).size !== normalized.length) throw new Error("La liste des relais contient des doublons.");
  return normalized;
}

async function hashTopic(projectId, secret) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(projectId + "\u0000" + secret));
  return bytesToHex(new Uint8Array(digest));
}

export async function validateInvitation(invitation) {
  if (!invitation || invitation.version !== 1) throw new Error("Version d'invitation inconnue.");
  if (typeof invitation.projectId !== "string" || !invitation.projectId.trim() || invitation.projectId.length > 200) throw new Error("Identité de projet invalide.");
  if (!PUBKEY.test(invitation.hostPubkey || "")) throw new Error("Clé publique de l'hôte invalide.");
  if (!HASH.test(invitation.topicHash || "")) throw new Error("Sujet de rendez-vous invalide.");
  if (!Number.isSafeInteger(invitation.createdAt) || invitation.createdAt <= 0) throw new Error("Date de création d'invitation invalide.");
  const secretBytes = decodeBase64Url(invitation.secret || "");
  if (secretBytes.length !== 32) throw new Error("Secret d'invitation invalide.");
  const relays = validateRelayUrls(invitation.relays);
  const expected = await hashTopic(invitation.projectId, invitation.secret);
  if (expected !== invitation.topicHash) throw new Error("Le sujet ne correspond pas au secret d'invitation.");
  return { ...invitation, relays };
}

export async function createInvitation({ projectId, hostSecretKey, relays, baseUrl, now = Date.now() }) {
  if (!(hostSecretKey instanceof Uint8Array) || hostSecretKey.length !== 32) throw new Error("Clé secrète Nostr invalide.");
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 200) throw new Error("Identité de projet invalide.");
  const secret = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const invitation = await validateInvitation({
    version: 1,
    projectId,
    hostPubkey: getPublicKey(hostSecretKey),
    topicHash: await hashTopic(projectId, secret),
    secret,
    relays: validateRelayUrls(relays),
    createdAt: Math.floor(now)
  });
  const token = encodeBase64Url(encoder.encode(JSON.stringify(invitation)));
  const url = new URL(baseUrl);
  url.hash = "paillasse-invite=" + token;
  return { invitation, token, url: url.href };
}

export async function parseInvitationToken(token) {
  let invitation;
  try {
    invitation = JSON.parse(new TextDecoder().decode(decodeBase64Url(token)));
  } catch {
    throw new Error("Jeton d'invitation illisible.");
  }
  return validateInvitation(invitation);
}

export async function parseInvitationUrl(value) {
  const url = new URL(value);
  const token = new URLSearchParams(url.hash.replace(/^#/, "")).get("paillasse-invite");
  if (!token) throw new Error("Aucune invitation pAIllasse dans cette adresse.");
  return parseInvitationToken(token);
}
