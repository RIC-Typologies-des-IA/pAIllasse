const MAX_DISCOVERY_RELAYS = 8;
const MAX_TURN_SERVERS = 16;
const MAX_CREDENTIAL_LENGTH = 512;
const MAX_CREDENTIAL_LIFETIME_MS = 24 * 60 * 60 * 1000;

function requireRouter(router) {
  if (!router || typeof router.invoke !== "function") {
    throw new TypeError("Un routeur de capacités pAIllasse est requis.");
  }
}

function requireRequestId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value)) {
    throw new TypeError("requestId réseau invalide.");
  }
  return value;
}

function requestId() {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis.");
  }
  return globalThis.crypto.randomUUID();
}

function normalizeExpiry(value, now) {
  if (!Number.isSafeInteger(value) || value <= now ||
      value > now + MAX_CREDENTIAL_LIFETIME_MS) {
    throw new Error("La configuration réseau est expirée ou sa durée de validité est excessive.");
  }
  return value;
}

function normalizeRelayUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError("URL de relais de découverte invalide."); }
  if (url.protocol !== "wss:" || url.username || url.password || url.search || url.hash) {
    throw new Error("Les relais de découverte doivent être des URL WSS sans identifiants.");
  }
  return url.href.replace(/\/$/, "");
}

export function normalizePeerDiscoveryConfiguration(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Configuration de découverte de pairs invalide.");
  }
  if (!Array.isArray(input.relays) || input.relays.length < 1 ||
      input.relays.length > MAX_DISCOVERY_RELAYS) {
    throw new TypeError("La découverte doit fournir de 1 à 8 relais.");
  }
  const relays = [...new Set(input.relays.map(normalizeRelayUrl))];
  if (!relays.length) throw new Error("Aucun relais de découverte utilisable.");
  return Object.freeze({
    protocol: "nostr",
    relays: Object.freeze(relays),
    expiresAt: normalizeExpiry(input.expiresAt, now)
  });
}

function normalizeIceUrl(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new TypeError("URL TURN invalide.");
  }
  const match = /^(turns?):(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/i.exec(value);
  if (!match) throw new TypeError("Une gateway TURN doit fournir une URL turn: ou turns: valide.");
  if (match[3] !== undefined && (Number(match[3]) < 1 || Number(match[3]) > 65535)) {
    throw new TypeError("Port TURN invalide.");
  }
  return value;
}

export function normalizeTurnRelayConfiguration(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      !Array.isArray(input.iceServers) || input.iceServers.length < 1 ||
      input.iceServers.length > MAX_TURN_SERVERS) {
    throw new TypeError("Configuration TURN invalide.");
  }
  const iceServers = input.iceServers.map(server => {
    if (!server || typeof server !== "object" || Array.isArray(server)) {
      throw new TypeError("Serveur TURN invalide.");
    }
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (!urls.length || urls.length > 8) throw new TypeError("Liste d'URL TURN invalide.");
    const username = server.username;
    const credential = server.credential;
    if (typeof username !== "string" || !username || username.length > MAX_CREDENTIAL_LENGTH ||
        typeof credential !== "string" || !credential || credential.length > MAX_CREDENTIAL_LENGTH) {
      throw new TypeError("Identifiants TURN temporaires manquants ou invalides.");
    }
    return Object.freeze({
      urls: Object.freeze([...new Set(urls.map(normalizeIceUrl))]),
      username,
      credential
    });
  });
  return Object.freeze({
    iceServers: Object.freeze(iceServers),
    expiresAt: normalizeExpiry(input.expiresAt, now)
  });
}

/** Load Nostr relay endpoints from the independently routed peer-discovery capability. */
export async function loadPeerDiscoveryConfiguration(router, {
  requestId: id = requestId(),
  now = Date.now()
} = {}) {
  requireRouter(router);
  const response = await router.invoke("peer-discovery", {
    operation: "get-relays",
    input: {},
    requestId: requireRequestId(id)
  });
  return normalizePeerDiscoveryConfiguration(response?.result ?? response, { now });
}

/** Load short-lived TURN credentials. They are returned in memory and never persisted here. */
export async function loadTurnRelayConfiguration(router, {
  requestId: id = requestId(),
  now = Date.now()
} = {}) {
  requireRouter(router);
  const response = await router.invoke("turn-relay", {
    operation: "get-ice-servers",
    input: {},
    requestId: requireRequestId(id)
  });
  return normalizeTurnRelayConfiguration(response?.result ?? response, { now });
}
