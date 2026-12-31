import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { isIP } from "node:net";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const CAPABILITY_ID = /^[a-z][a-z0-9-]{0,79}$/;
const BEARER = /^Bearer ([A-Za-z0-9_-]{32,128})$/;

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

function normalizeOrigin(value) {
  let url;
  try { url = new URL(requireText(value, "Origin", 2048)); }
  catch { throw new TypeError("Origin invalide."); }
  if (!["https:", "http:"].includes(url.protocol) || url.origin !== value ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Seules les origines HTTPS exactes sont admises, sauf origine loopback HTTP.");
  }
  return url.origin;
}

function normalizeScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length < 1 || scopes.length > 32) {
    throw new TypeError("Une session doit recevoir de 1 à 32 capacités explicites.");
  }
  const normalized = [...new Set(scopes.map(value => requireText(value, "capabilityId", 80)))];
  if (normalized.some(value => !CAPABILITY_ID.test(value))) throw new TypeError("Identifiant de capacité invalide.");
  return Object.freeze(normalized);
}

function hashToken(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * In-memory pairing authority. Pairing codes are single-use; session tokens are
 * short-lived, origin-bound, capability-scoped, and never persisted by this module.
 */
export function createLocalSessionAuthority({
  allowedOrigins,
  principalIdentityId = null,
  maxSessionTtlMs = 5 * 60 * 1000,
  pairingTtlMs = 2 * 60 * 1000,
  now = Date.now
} = {}) {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length < 1) {
    throw new TypeError("Une liste d'origines exactes autorisées est requise.");
  }
  const origins = new Set(allowedOrigins.map(normalizeOrigin));
  const principalId = principalIdentityId === null ? null : requireText(principalIdentityId, "principalIdentityId", 256);
  if (!Number.isSafeInteger(maxSessionTtlMs) || maxSessionTtlMs < 30_000 || maxSessionTtlMs > 60 * 60 * 1000 ||
      !Number.isSafeInteger(pairingTtlMs) || pairingTtlMs < 10_000 || pairingTtlMs > 10 * 60 * 1000) {
    throw new TypeError("Durées de session ou d'appairage invalides.");
  }
  if (typeof now !== "function") throw new TypeError("now doit être une fonction.");
  const pairings = new Map();
  const sessions = new Map();

  function issuePairingCode({ origin, scopes, ttlMs = pairingTtlMs } = {}) {
    const normalizedOrigin = normalizeOrigin(origin);
    if (!origins.has(normalizedOrigin)) throw new Error("Origine non autorisée pour l'appairage.");
    const normalizedScopes = normalizeScopes(scopes);
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 10_000 || ttlMs > pairingTtlMs) {
      throw new TypeError("Durée du code d'appairage invalide.");
    }
    const code = randomBytes(24).toString("base64url");
    const id = randomBytes(16).toString("hex");
    const expiresAt = now() + ttlMs;
    pairings.set(id, {
      hash: hashToken(code),
      origin: normalizedOrigin,
      scopes: normalizedScopes,
      expiresAt
    });
    return Object.freeze({ code, expiresAt, origin: normalizedOrigin, scopes: normalizedScopes });
  }

  function pair({ code, origin } = {}) {
    const normalizedOrigin = normalizeOrigin(origin);
    if (!origins.has(normalizedOrigin)) throw new Error("Origine non autorisée.");
    const candidate = requireText(code, "code d'appairage", 128);
    const candidateHash = hashToken(candidate);
    let matchedId = null;
    let matched = null;
    for (const [id, entry] of pairings) {
      if (entry.expiresAt <= now()) {
        pairings.delete(id);
        continue;
      }
      if (entry.origin === normalizedOrigin && timingSafeEqual(entry.hash, candidateHash)) {
        matchedId = id;
        matched = entry;
      }
    }
    if (!matched) throw new Error("Code d'appairage invalide, expiré ou déjà utilisé.");
    pairings.delete(matchedId);
    const token = randomBytes(32).toString("base64url");
    const sessionId = randomBytes(16).toString("hex");
    const expiresAt = now() + maxSessionTtlMs;
    for (const [key, existing] of sessions) {
      if (existing.origin === normalizedOrigin) sessions.delete(key);
    }
    sessions.set(hashToken(token).toString("hex"), {
      sessionId, origin: normalizedOrigin, scopes: matched.scopes, expiresAt
    });
    return Object.freeze({ sessionToken: token, expiresAt, scopes: matched.scopes });
  }

  function refreshSession(token, origin) {
    if (typeof token !== "string" || !token) return null;
    const normalizedOrigin = typeof origin === "string" ? origin : "";
    const key = hashToken(token).toString("hex");
    const session = sessions.get(key);
    if (!session) return null;
    if (session.expiresAt <= now()) {
      sessions.delete(key);
      return null;
    }
    if (session.origin !== normalizedOrigin) return null;
    const nextToken = randomBytes(32).toString("base64url");
    const expiresAt = now() + maxSessionTtlMs;
    sessions.delete(key);
    sessions.set(hashToken(nextToken).toString("hex"), {
      ...session, expiresAt
    });
    return Object.freeze({
      sessionToken: nextToken, expiresAt, scopes: session.scopes
    });
  }

  function authenticateRequest(request) {
    const origin = request.headers.get("origin");
    if (!origin || !origins.has(origin)) return null;
    const match = BEARER.exec(request.headers.get("authorization") || "");
    if (!match) return null;
    const key = hashToken(match[1]).toString("hex");
    const session = sessions.get(key);
    if (!session) return null;
    if (session.expiresAt <= now()) {
      sessions.delete(key);
      return null;
    }
    if (session.origin !== origin) return null;
    return Object.freeze({
      authenticated: true,
      identityId: principalId || "local-gateway-session:" + session.sessionId,
      grants: session.scopes.map(capabilityId => Object.freeze({ capabilityId, active: true })),
      sessionExpiresAt: session.expiresAt,
      sessionId: session.sessionId
    });
  }

  function revokeSession(token, origin = null) {
    if (typeof token !== "string" || !token) return false;
    const key = hashToken(token).toString("hex");
    const session = sessions.get(key);
    if (!session || (origin !== null && session.origin !== origin)) return false;
    return sessions.delete(key);
  }

  function revokeAllSessions() {
    const count = sessions.size;
    sessions.clear();
    pairings.clear();
    return count;
  }

  return Object.freeze({ issuePairingCode, pair, authenticateRequest, refreshSession, revokeSession, revokeAllSessions });
}

function isLoopbackHost(host) {
  const value = host.toLowerCase().replace(/^\[|\]$/g, "");
  return (isIP(value) === 4 && value.startsWith("127.")) ||
    (isIP(value) === 6 && value === "::1");
}

function formatHost(host, port) {
  const value = host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host;
  return value + ":" + port;
}

async function readJsonBody(request, maxBytes) {
  const declared = request.headers["content-length"];
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    request.resume();
    const error = new Error("Requête trop volumineuse."); error.status = 413; throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      request.resume();
      const error = new Error("Requête trop volumineuse."); error.status = 413; throw error;
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { const error = new Error("Corps JSON invalide."); error.status = 400; throw error; }
}

function sendJson(response, status, value, corsHeaders = {}) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...corsHeaders
  });
  response.end(body);
}

export function createLocalGatewayServer({
  handler,
  sessionAuthority,
  host = "127.0.0.1",
  port = 43821,
  allowedOrigins,
  allowedHosts,
  basePath = "",
  tls = null,
  maxPairBodyBytes = 16_384,
  maxResponseBytes = 8 * 1024 * 1024
} = {}) {
  if (typeof handler !== "function") throw new TypeError("handler gateway requis.");
  if (!sessionAuthority || typeof sessionAuthority.pair !== "function" ||
      typeof sessionAuthority.authenticateRequest !== "function") {
    throw new TypeError("sessionAuthority requis.");
  }
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length < 1) throw new TypeError("allowedOrigins requis.");
  if (typeof basePath !== "string" || (basePath && (!basePath.startsWith("/") || basePath.includes("..") || basePath.includes("?") || basePath.includes("#")))) {
    throw new TypeError("basePath de gateway invalide.");
  }
  const normalizedBasePath = basePath.replace(/\/$/, "");
  const origins = new Set(allowedOrigins.map(normalizeOrigin));
  if (typeof host !== "string" || !host.trim() || host === "0.0.0.0" || host === "::" ||
      host === "*" || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError("La gateway doit écouter sur une adresse d'interface explicite, jamais sur un wildcard.");
  }
  if (tls && (!tls.key || !tls.cert)) throw new Error("TLS exige une clé et un certificat.");
  if (!isLoopbackHost(host) && (!tls || !tls.key || !tls.cert)) {
    throw new Error("Un bind réseau local non-loopback exige un certificat et une clé TLS.");
  }
  if (allowedHosts !== undefined && (!Array.isArray(allowedHosts) || allowedHosts.length < 1 ||
      allowedHosts.some(value => typeof value !== "string" || !value.trim()))) {
    throw new TypeError("allowedHosts doit contenir des hôtes exacts.");
  }
  if (!Number.isSafeInteger(maxPairBodyBytes) || maxPairBodyBytes < 1024 || maxPairBodyBytes > 64 * 1024 ||
      !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 64 * 1024 * 1024) {
    throw new TypeError("Limites HTTP invalides.");
  }

  let effectivePort = port;
  let acceptedHosts = new Set((allowedHosts || []).map(value => value.toLowerCase()));
  const create = tls ? createHttpsServer : createHttpServer;

  const server = create(tls || {}, async (incoming, outgoing) => {
    const origin = incoming.headers.origin;
    const cors = origin && origins.has(origin) ? {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type, Idempotency-Key, X-Paillasse-Challenge",
      "access-control-max-age": "300",
      "vary": "Origin"
    } : {};
    try {
      const hostHeader = String(incoming.headers.host || "").toLowerCase();
      if (!acceptedHosts.has(hostHeader)) {
        incoming.resume();
        sendJson(outgoing, 421, { error: { code: "HOST_NOT_ALLOWED", message: "Hôte HTTP non autorisé." } });
        return;
      }
      if (!origin || !origins.has(origin)) {
        incoming.resume();
        sendJson(outgoing, 403, { error: { code: "ORIGIN_NOT_ALLOWED", message: "Origine navigateur non autorisée." } });
        return;
      }
      if (incoming.method === "OPTIONS") {
        incoming.resume();
        outgoing.writeHead(204, { ...cors, "content-length": "0" });
        outgoing.end();
        return;
      }
      const url = new URL(incoming.url || "/", (tls ? "https://" : "http://") + hostHeader);
      if (url.pathname === normalizedBasePath + "/v1/local/pair" && incoming.method === "POST") {
        const payload = await readJsonBody(incoming, maxPairBodyBytes);
        const result = sessionAuthority.pair({ code: payload.code, origin });
        sendJson(outgoing, 200, result, cors);
        return;
      }
      if (url.pathname === normalizedBasePath + "/v1/local/refresh" && incoming.method === "POST") {
        const match = BEARER.exec(String(incoming.headers.authorization || ""));
        const refreshed = match ? sessionAuthority.refreshSession?.(match[1], origin) : null;
        if (!refreshed) {
          sendJson(outgoing, 401, { error: { code: "SESSION_NOT_REFRESHABLE", message: "Session inconnue, expirée ou associée à une autre origine." } }, cors);
          return;
        }
        sendJson(outgoing, 200, refreshed, cors);
        return;
      }
      if (url.pathname === normalizedBasePath + "/v1/local/revoke-session" && incoming.method === "POST") {
        const match = BEARER.exec(String(incoming.headers.authorization || ""));
        if (!match || !sessionAuthority.revokeSession(match[1], origin)) {
          sendJson(outgoing, 401, { error: { code: "SESSION_NOT_FOUND", message: "Session inconnue ou déjà révoquée." } }, cors);
          return;
        }
        outgoing.writeHead(204, { ...cors, "content-length": "0", "cache-control": "no-store" });
        outgoing.end();
        return;
      }
      const headers = new Headers();
      const forwardedHeaders = new Set([
        "accept", "authorization", "content-type", "idempotency-key",
        "origin", "x-paillasse-challenge"
      ]);
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (!forwardedHeaders.has(name)) continue;
        if (Array.isArray(value)) headers.set(name, value.join(", "));
        else if (typeof value === "string") headers.set(name, value);
      }
      const body = ["GET", "HEAD"].includes(incoming.method) ? undefined : incoming;
      const controller = new AbortController();
      incoming.once("aborted", () => controller.abort());
      outgoing.once("close", () => {
        if (!outgoing.writableEnded) controller.abort();
      });
      const request = new Request(url, {
        method: incoming.method,
        headers,
        signal: controller.signal,
        ...(body ? { body, duplex: "half" } : {})
      });
      const response = await handler(request);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > maxResponseBytes) {
        sendJson(outgoing, 502, { error: { code: "RESPONSE_TOO_LARGE", message: "Réponse gateway trop volumineuse." } }, cors);
        return;
      }
      outgoing.writeHead(response.status, {
        ...Object.fromEntries(response.headers.entries()),
        ...cors,
        "content-length": String(bytes.length),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
      });
      outgoing.end(bytes);
    } catch (error) {
      if (outgoing.headersSent) { outgoing.destroy(); return; }
      sendJson(outgoing, Number.isInteger(error?.status) ? error.status : 400, {
        error: {
          code: typeof error?.code === "string" ? error.code : "LOCAL_GATEWAY_REQUEST_FAILED",
          message: typeof error?.message === "string" ? error.message.slice(0, 300) : "Requête gateway invalide."
        }
      }, cors);
    }
  });

  async function listen() {
    if (server.listening) return server.address();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    const address = server.address();
    effectivePort = address.port;
    if (acceptedHosts.size === 0) acceptedHosts = new Set([formatHost(host, effectivePort).toLowerCase()]);
    return address;
  }

  async function close() {
    if (!server.listening) return;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    sessionAuthority.revokeAllSessions?.();
  }

  return Object.freeze({ server, listen, close, get port() { return effectivePort; } });
}
