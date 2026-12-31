import { createHmac } from "node:crypto";

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

export function createCoturnRestCredentialIssuer({
  vault, credentialRef, urls, ttlSeconds = 600, now = Date.now
} = {}) {
  if (!vault || typeof vault.withSecret !== "function") throw new TypeError("Coffre de credentials requis.");
  const reference = requireText(credentialRef, "credentialRef", 160);
  if (!Array.isArray(urls) || urls.length < 1 || urls.length > 8) throw new TypeError("URLs TURN invalides.");
  const normalizedUrls = Object.freeze(urls.map(value => {
    const url = requireText(value, "URL TURN", 2048);
    if (!/^(turn|turns):/i.test(url)) throw new TypeError("Une URL TURN doit utiliser turn: ou turns:.");
    return url;
  }));
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 3600) {
    throw new TypeError("Durée de credential TURN invalide (60 à 3600 secondes).");
  }
  if (typeof now !== "function") throw new TypeError("now doit être une fonction.");
  return async function issueTurnCredentials({ principal, signal } = {}) {
    if (signal?.aborted) throw Object.assign(new Error("Requête TURN annulée."), { code: "REQUEST_ABORTED" });
    const identityId = requireText(principal?.identityId, "identityId", 256);
    const expiresAt = Math.floor(now() / 1000) + ttlSeconds;
    const username = expiresAt + ":" + identityId;
    const credential = await vault.withSecret(reference, secret =>
      createHmac("sha1", secret).update(username, "utf8").digest("base64"));
    if (signal?.aborted) throw Object.assign(new Error("Requête TURN annulée."), { code: "REQUEST_ABORTED" });
    return Object.freeze({
      iceServers: Object.freeze([Object.freeze({
        urls: normalizedUrls, username, credential
      })]),
      expiresAt: expiresAt * 1000
    });
  };
}
