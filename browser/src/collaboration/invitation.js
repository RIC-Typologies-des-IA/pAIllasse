const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PROJECT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIN_LIFETIME_SECONDS = 60;
const MAX_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

function cryptoApi() {
  if (!globalThis.crypto?.getRandomValues || typeof globalThis.crypto.randomUUID !== "function") {
    throw new Error("La création d'invitations nécessite Web Crypto sur HTTPS ou localhost.");
  }
  return globalThis.crypto;
}

function toBase64Url(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("Jeton d'invitation base64url invalide.");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function normalizeRelays(relays) {
  if (!Array.isArray(relays) || relays.length === 0 || relays.length > 16) {
    throw new TypeError("Une invitation doit déclarer entre 1 et 16 relais Nostr.");
  }
  const normalized = relays.map(value => {
    let url;
    try { url = new URL(value); } catch { throw new TypeError("URL de relais Nostr invalide."); }
    if (url.protocol !== "wss:" || url.username || url.password || url.search || url.hash) {
      throw new TypeError("Un relais d'invitation doit utiliser WSS sans identifiants, requête ni fragment.");
    }
    return url.toString();
  });
  if (new Set(normalized).size !== normalized.length) throw new TypeError("Les relais d'invitation doivent être uniques.");
  return normalized;
}

function validatePayload(payload, { now = Date.now(), checkExpiry = true } = {}) {
  if (!payload || payload.version !== 1 ||
      typeof payload.projectId !== "string" || !PROJECT_ID_PATTERN.test(payload.projectId) ||
      typeof payload.invitationId !== "string" || !UUID_PATTERN.test(payload.invitationId) ||
      !Number.isSafeInteger(payload.createdAt) || !Number.isSafeInteger(payload.expiresAt) ||
      payload.createdAt < 0 || payload.expiresAt <= payload.createdAt ||
      payload.expiresAt - payload.createdAt < MIN_LIFETIME_SECONDS * 1000 ||
      payload.expiresAt - payload.createdAt > MAX_LIFETIME_SECONDS * 1000 ||
      (checkExpiry && (payload.createdAt > now + 30000 || payload.expiresAt <= now))) {
    throw new TypeError("Métadonnées d'invitation invalides ou expirées.");
  }
  const secret = typeof payload.secret === "string" ? fromBase64Url(payload.secret) : payload.secret;
  if (!(secret instanceof Uint8Array) || secret.byteLength !== 32) {
    throw new TypeError("Le secret d'invitation doit contenir exactement 32 octets.");
  }
  return {
    version: 1,
    projectId: payload.projectId,
    invitationId: payload.invitationId,
    relays: normalizeRelays(payload.relays),
    secret,
    createdAt: payload.createdAt,
    expiresAt: payload.expiresAt
  };
}

export function encodeInvitationToken(invitation) {
  const normalized = validatePayload(invitation, { now: invitation.createdAt, checkExpiry: false });
  const payload = {
    version: normalized.version,
    projectId: normalized.projectId,
    invitationId: normalized.invitationId,
    relays: normalized.relays,
    secret: toBase64Url(normalized.secret),
    createdAt: normalized.createdAt,
    expiresAt: normalized.expiresAt
  };
  return toBase64Url(encoder.encode(JSON.stringify(payload)));
}

export function parseInvitationToken(token, { now = Date.now() } = {}) {
  if (typeof token !== "string" || token.length === 0 || token.length > 8192) {
    throw new TypeError("Jeton d'invitation absent ou trop volumineux.");
  }
  let payload;
  try { payload = JSON.parse(decoder.decode(fromBase64Url(token))); }
  catch { throw new TypeError("Le contenu du jeton d'invitation est illisible."); }
  return validatePayload(payload, { now, checkExpiry: true });
}

export function createInvitation({
  projectId, relays, lifetimeSeconds = 86400, now = Date.now()
} = {}) {
  cryptoApi();
  if (typeof projectId !== "string" || !PROJECT_ID_PATTERN.test(projectId)) {
    throw new TypeError("Identifiant de projet invalide.");
  }
  if (!Number.isSafeInteger(lifetimeSeconds) ||
      lifetimeSeconds < MIN_LIFETIME_SECONDS || lifetimeSeconds > MAX_LIFETIME_SECONDS ||
      !Number.isSafeInteger(now) || now < 0) {
    throw new TypeError("Durée ou date d'invitation invalide.");
  }
  const invitation = {
    version: 1,
    projectId,
    invitationId: globalThis.crypto.randomUUID(),
    relays: normalizeRelays(relays),
    secret: globalThis.crypto.getRandomValues(new Uint8Array(32)),
    createdAt: now,
    expiresAt: now + lifetimeSeconds * 1000
  };
  return { ...invitation, token: encodeInvitationToken(invitation) };
}

export function renewInvitation({ projectId, relays, lifetimeSeconds = 86400, now = Date.now() } = {}) {
  return createInvitation({ projectId, relays, lifetimeSeconds, now });
}

export function buildInvitationUrl(baseUrl, invitationOrToken) {
  let url;
  try { url = new URL(baseUrl); } catch { throw new TypeError("URL de base de l'application invalide."); }
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new TypeError("Un lien d'invitation doit être généré depuis HTTPS ou localhost.");
  }
  const token = typeof invitationOrToken === "string"
    ? invitationOrToken
    : invitationOrToken?.token || encodeInvitationToken(invitationOrToken);
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new TypeError("Jeton d'invitation invalide.");
  }
  url.hash = "paillasse-invite=" + token;
  return url.toString();
}

export function parseInvitationUrl(value, options = {}) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError("URL d'invitation invalide."); }
  const match = /^#paillasse-invite=([A-Za-z0-9_-]+)$/.exec(url.hash);
  if (!match) throw new TypeError("Le lien ne contient pas de fragment d'invitation pAIllasse valide.");
  return parseInvitationToken(match[1], options);
}
