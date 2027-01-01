import { createHash } from "node:crypto";
import { createEncryptedSecretVault } from "./secret-vault.mjs";
import { createLocalSessionAuthority, createLocalGatewayServer } from "./local-server.mjs";
import { createProviderCapabilityHandlers } from "./provider-adapter.mjs";
import { createNetworkCapabilityHandlers } from "./network-capability-handlers.mjs";
import { createDocumentStorageCapabilityHandler } from "./document-storage.mjs";
import { createGatewayRequestHandler } from "../../browser/src/gateways/server.js";
import { normalizeGatewayManifest } from "../../browser/src/gateways/gateway-capabilities.js";

function buildManifest(providerModels, additionalCapabilities = []) {
  const grouped = new Map();
  for (const model of providerModels) {
    const current = grouped.get(model.capabilityId) || [];
    current.push({ id: model.id, label: model.label || model.id });
    grouped.set(model.capabilityId, current);
  }
  const privateConfiguration = [
    ...providerModels.map(model => [
      model.id, model.label || model.id, model.capabilityId, model.endpoint, model.upstreamModel,
      model.credentialRef, model.authHeader || "authorization",
      model.authScheme || "Bearer", model.operation || null
    ]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ...additionalCapabilities.map(capability => [
      capability.id, capability.contractVersion || "1.0.0",
      [...(capability.operations || [])].sort(),
      [...(capability.models || [])].map(model => model.id).sort()
    ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  ];
  const manifestRevision = createHash("sha256")
    .update(JSON.stringify(privateConfiguration))
    .digest("hex").slice(0, 32);
  const descriptors = [...grouped.entries()].map(([id, models]) => ({
    id,
    contractVersion: "1.0.0",
    operations: id === "llm-inference" ? ["chat-completions"] : ["score"],
    models,
    manifestRevision
  }));
  const versionedAdditional = additionalCapabilities.map(capability => ({
    ...capability, manifestRevision
  }));
  return normalizeGatewayManifest({
    manifestRevision,
    capabilities: [...descriptors, ...versionedAdditional]
  });
}

/**
 * Compose the personal gateway runtime from the shared pAIllasse gateway protocol.
 * The machine proof signer remains an injected adapter and must use the machine's
 * non-exportable identity key; this module deliberately does not invent an identity.
 */
export async function createPersonalGateway({
  identity,
  vaultPath,
  vaultPassphrase,
  initializeVault = false,
  providerModels = [],
  additionalCapabilities = [],
  additionalCapabilityHandlers = {},
  createIdentityProof,
  allowedOrigins,
  host = "127.0.0.1",
  port = 43821,
  allowedHosts,
  tls = null,
  idleTimeoutMs = 5 * 60 * 1000,
  fetchImpl = globalThis.fetch,
  getPeerDiscoveryRelays,
  issueTurnCredentials,
  documentStorage = null
} = {}) {
  if (typeof createIdentityProof !== "function") {
    throw new TypeError("Le signataire de preuve d'identité machine pAIllasse est obligatoire.");
  }
  if (!Array.isArray(providerModels)) {
    throw new TypeError("providerModels doit être un tableau.");
  }
  const vault = createEncryptedSecretVault({ filePath: vaultPath, idleTimeoutMs });
  if (initializeVault) await vault.initialize(vaultPassphrase);
  else await vault.unlock(vaultPassphrase);

  try {
    const hasDiscoveryProvider = typeof getPeerDiscoveryRelays === "function";
    const hasTurnProvider = typeof issueTurnCredentials === "function";
    if (documentStorage !== null && (!documentStorage || typeof documentStorage !== "object" ||
        typeof documentStorage.rootDirectory !== "string" || typeof documentStorage.authorize !== "function")) {
      throw new TypeError("documentStorage doit fournir rootDirectory et authorize.");
    }
    const networkCapabilities = [
      ...(hasDiscoveryProvider ? [
        { id: "peer-discovery", contractVersion: "1.0.0", operations: ["get-relays"], models: [] }
      ] : []),
      ...(hasTurnProvider ? [
        { id: "turn-relay", contractVersion: "1.0.0", operations: ["get-ice-servers"], models: [] }
      ] : []),
      ...(documentStorage ? [
        { id: "document-storage", contractVersion: "1.0.0", operations: ["store-object", "read-object"], models: [] }
      ] : [])
    ];
    if (!Array.isArray(additionalCapabilities) ||
        providerModels.length + additionalCapabilities.length + networkCapabilities.length + (documentStorage ? 1 : 0) === 0) {
      throw new TypeError("La gateway doit exposer au moins une capacité configurée.");
    }
    const manifest = buildManifest(providerModels, [...additionalCapabilities, ...networkCapabilities]);
    const providerHandlers = createProviderCapabilityHandlers({
      vault, models: providerModels, fetchImpl
    });
    const networkHandlers = hasDiscoveryProvider || hasTurnProvider
      ? createNetworkCapabilityHandlers({ getPeerDiscoveryRelays, issueTurnCredentials })
      : {};
    const storageHandlers = documentStorage ? {
      "document-storage": createDocumentStorageCapabilityHandler(documentStorage)
    } : {};
    const capabilityHandlers = Object.create(null);
    for (const source of [providerHandlers, networkHandlers, storageHandlers, additionalCapabilityHandlers]) {
      for (const [capabilityId, handler] of Object.entries(source || {})) {
        if (capabilityHandlers[capabilityId]) {
          throw new Error("Handler de capacité déclaré plusieurs fois : " + capabilityId);
        }
        capabilityHandlers[capabilityId] = handler;
      }
    }
    const frozenCapabilityHandlers = Object.freeze(capabilityHandlers);
    const sessionAuthority = createLocalSessionAuthority({
      allowedOrigins, principalIdentityId: identity?.ownerIdentityId
    });
    const handler = createGatewayRequestHandler({
      identity,
      getManifest: async () => manifest,
      createIdentityProof,
      authenticateRequest: request => sessionAuthority.authenticateRequest(request),
      capabilityHandlers: frozenCapabilityHandlers
    });
    const server = createLocalGatewayServer({
      handler, sessionAuthority, host, port, allowedOrigins, allowedHosts, basePath: identity.basePath || "", tls
    });

    return Object.freeze({
      vault,
      server,
      sessionAuthority,
      manifest,
      async start() {
        if (!vault.isUnlocked) throw new Error("Déverrouillez le coffre avant de démarrer la gateway.");
        return server.listen();
      },
      issuePairingCode(options) {
        if (!vault.isUnlocked) throw new Error("Le coffre doit être déverrouillé pour appairer la PWA.");
        if (!Array.isArray(options?.scopes) || options.scopes.some(scope =>
          !manifest.capabilities.some(capability => capability.id === scope))) {
          throw new Error("Les scopes d'appairage doivent appartenir au manifeste courant de la gateway.");
        }
        return sessionAuthority.issuePairingCode(options);
      },
      async unlock(passphrase) {
        const result = await vault.unlock(passphrase);
        sessionAuthority.revokeAllSessions();
        return result;
      },
      lock() {
        sessionAuthority.revokeAllSessions();
        return vault.lock();
      },
      async close() {
        await server.close();
        sessionAuthority.revokeAllSessions();
        vault.lock();
      }
    });
  } catch (error) {
    vault.lock();
    throw error;
  }
}
