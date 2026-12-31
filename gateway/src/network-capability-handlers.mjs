import {
  normalizePeerDiscoveryConfiguration,
  normalizeTurnRelayConfiguration
} from "../../browser/src/gateways/network-capabilities.js";

function requireProvider(value, name) {
  if (typeof value !== "function") throw new TypeError(name + " doit être une fonction.");
  return value;
}

function requirePrincipal(principal) {
  if (!principal || typeof principal !== "object" ||
      typeof principal.identityId !== "string" || !principal.identityId.trim()) {
    throw new Error("Une identité authentifiée est requise pour le service réseau.");
  }
}

function requireEmptyInput(input) {
  if (input === undefined || input === null) return;
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== 0) {
    throw new TypeError("Cette opération réseau n'accepte aucun paramètre client.");
  }
}

export function createNetworkCapabilityHandlers({
  getPeerDiscoveryRelays,
  issueTurnCredentials,
  now = Date.now
} = {}) {
  if (typeof now !== "function") throw new TypeError("now doit être une fonction.");
  if (getPeerDiscoveryRelays !== undefined && typeof getPeerDiscoveryRelays !== "function") {
    throw new TypeError("getPeerDiscoveryRelays doit être une fonction.");
  }
  if (issueTurnCredentials !== undefined && typeof issueTurnCredentials !== "function") {
    throw new TypeError("issueTurnCredentials doit être une fonction.");
  }
  if (typeof getPeerDiscoveryRelays !== "function" && typeof issueTurnCredentials !== "function") {
    throw new TypeError("Au moins une capacité réseau doit être configurée.");
  }

  const handlers = Object.create(null);
  if (typeof getPeerDiscoveryRelays === "function") {
    const getRelays = requireProvider(getPeerDiscoveryRelays, "getPeerDiscoveryRelays");
    handlers["peer-discovery"] = Object.freeze({
      async invoke({ operation, input, principal, signal } = {}) {
        if (operation !== "get-relays") throw new Error("Opération peer-discovery inconnue.");
        requireEmptyInput(input);
        requirePrincipal(principal);
        if (signal?.aborted) throw Object.assign(new Error("Requête annulée."), { code: "REQUEST_ABORTED" });
        const result = await getRelays({ principal, signal });
        return normalizePeerDiscoveryConfiguration(result, { now: now() });
      }
    });
  }
  if (typeof issueTurnCredentials === "function") {
    const issueCredentials = requireProvider(issueTurnCredentials, "issueTurnCredentials");
    handlers["turn-relay"] = Object.freeze({
      async invoke({ operation, input, principal, signal } = {}) {
        if (operation !== "get-ice-servers") throw new Error("Opération turn-relay inconnue.");
        requireEmptyInput(input);
        requirePrincipal(principal);
        if (signal?.aborted) throw Object.assign(new Error("Requête annulée."), { code: "REQUEST_ABORTED" });
        const result = await issueCredentials({ principal, signal });
        return normalizeTurnRelayConfiguration(result, { now: now() });
      }
    });
  }
  return Object.freeze(handlers);
}
