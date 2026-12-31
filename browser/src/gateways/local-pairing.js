function normalizeGatewayEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError("Endpoint gateway invalide."); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = host === "127.0.0.1" || host === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Une gateway distante doit utiliser HTTPS ; HTTP est réservé à loopback.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Endpoint gateway contenant des champs interdits.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

async function readJson(response, label) {
  if (!response.ok) throw new Error(label + " (HTTP " + response.status + ").");
  const declared = response.headers?.get?.("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > 16_384) {
    throw new RangeError("Réponse d'appairage trop volumineuse.");
  }
  let text = "";
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 16_384) {
          await reader.cancel();
          throw new RangeError("Réponse d'appairage trop volumineuse.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } else {
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > 16_384) {
      throw new RangeError("Réponse d'appairage trop volumineuse.");
    }
  }
  try { return JSON.parse(text); }
  catch { throw new Error("Réponse d'appairage invalide."); }
}

/**
 * Exchanges a one-time console pairing code for an in-memory, scoped session.
 * The provider credentials never enter the PWA. The returned token is not persisted.
 */
export async function pairGatewaySession({
  endpoint,
  pairingCode,
  fetchImpl = globalThis.fetch,
  now = Date.now
} = {}) {
  const baseUrl = normalizeGatewayEndpoint(endpoint);
  if (typeof pairingCode !== "string" || pairingCode.length < 24 || pairingCode.length > 128) {
    throw new TypeError("Code d'appairage invalide.");
  }
  if (typeof fetchImpl !== "function" || typeof now !== "function") {
    throw new TypeError("fetch et horloge doivent être disponibles.");
  }
  const response = await fetchImpl(baseUrl + "/v1/local/pair", {
    method: "POST",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: pairingCode })
  });
  const result = await readJson(response, "Appairage gateway refusé");
  if (typeof result.sessionToken !== "string" ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(result.sessionToken) ||
      !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= now() ||
      !Array.isArray(result.scopes) || result.scopes.length < 1 ||
      result.scopes.some(scope => typeof scope !== "string" || !/^[a-z][a-z0-9-]{0,79}$/.test(scope))) {
    throw new Error("La gateway a retourné une session invalide.");
  }

  let token = result.sessionToken;
  let expiresAt = result.expiresAt;
  const scopes = Object.freeze([...new Set(result.scopes)]);
  let refreshPromise = null;

  async function refresh() {
    const current = token;
    if (!current || expiresAt <= now()) {
      token = null;
      throw new Error("La session gateway a expiré ; un nouvel appairage est nécessaire.");
    }
    const refreshedResponse = await fetchImpl(baseUrl + "/v1/local/refresh", {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      headers: { authorization: "Bearer " + current }
    });
    const refreshed = await readJson(refreshedResponse, "Renouvellement de session gateway refusé");
    const refreshedScopes = Array.isArray(refreshed.scopes) ? [...new Set(refreshed.scopes)] : [];
    if (typeof refreshed.sessionToken !== "string" ||
        !/^[A-Za-z0-9_-]{32,128}$/.test(refreshed.sessionToken) ||
        !Number.isSafeInteger(refreshed.expiresAt) || refreshed.expiresAt <= now() ||
        JSON.stringify([...refreshedScopes].sort()) !== JSON.stringify([...scopes].sort())) {
      token = null;
      throw new Error("La gateway a retourné un renouvellement de session invalide ou élargi.");
    }
    token = refreshed.sessionToken;
    expiresAt = refreshed.expiresAt;
    return token;
  }

  return Object.freeze({
    endpoint: baseUrl,
    scopes,
    get expiresAt() { return expiresAt; },
    async getSessionToken() {
      if (!token || expiresAt <= now()) {
        token = null;
        throw new Error("La session gateway a expiré ; un nouvel appairage est nécessaire.");
      }
      if (expiresAt - now() > 60_000) return token;
      if (!refreshPromise) {
        refreshPromise = refresh().finally(() => { refreshPromise = null; });
      }
      return refreshPromise;
    },
    async revoke() {
      if (refreshPromise) await refreshPromise.catch(() => {});
      const current = token;
      token = null;
      expiresAt = now();
      if (!current) return false;
      const revoked = await fetchImpl(baseUrl + "/v1/local/revoke-session", {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        headers: { authorization: "Bearer " + current }
      });
      if (revoked.status === 204 || revoked.status === 401) return revoked.status === 204;
      throw new Error("La révocation de session gateway a échoué (HTTP " + revoked.status + ").");
    }
  });
}
