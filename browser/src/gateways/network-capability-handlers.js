import {
  normalizePeerDiscoveryConfiguration,
  normalizeTurnRelayConfiguration
} from "./network-capabilities.js";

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

/**
 * Build server-side handlers for independently advertised peer-discovery and TURN capabilities.
 * TURN credentials are minted per authenticated principal and returned only for the current request.
 */
export function createNetworkCapabilityHandlers({
  getPeerDiscoveryRelays,
  issueTurnCredentials,
  now = Date.now
} = {}) {
  const getRelays = requireProvider(getPeerDiscoveryRelays, "getPeerDiscoveryRelays");
  const issueCredentials = requireProvider(issueTurnCredentials, "issueTurnCredentials");
  if (typeof now !== "function") throw new TypeError("now doit être une fonction.");

  return Object.freeze({
    "peer-discovery": Object.freeze({
      async invoke({ operation, input, principal, signal } = {}) {
        if (operation !== "get-relays") throw new Error("Opération peer-discovery inconnue.");
        requireEmptyInput(input);
        requirePrincipal(principal);
        if (signal?.aborted) throw Object.assign(new Error("Requête annulée."), { code: "REQUEST_ABORTED" });
        const result = await getRelays({ principal, signal });
        return normalizePeerDiscoveryConfiguration(result, { now: now() });
      }
    }),
    "turn-relay": Object.freeze({
      async invoke({ operation, input, principal, signal } = {}) {
        if (operation !== "get-ice-servers") throw new Error("Opération turn-relay inconnue.");
        requireEmptyInput(input);
        requirePrincipal(principal);
        if (signal?.aborted) throw Object.assign(new Error("Requête annulée."), { code: "REQUEST_ABORTED" });
        const result = await issueCredentials({ principal, signal });
        return normalizeTurnRelayConfiguration(result, { now: now() });
      }
    })
  });
}
