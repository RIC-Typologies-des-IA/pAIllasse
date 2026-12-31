import { createHash } from "node:crypto";
import { createEncryptedSecretVault } from "./secret-vault.mjs";
import { createLocalSessionAuthority, createLocalGatewayServer } from "./local-server.mjs";
import { createProviderCapabilityHandlers } from "./provider-adapter.mjs";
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
  return normalizeGatewayManifest({
    manifestRevision,
    capabilities: [...descriptors, ...additionalCapabilities]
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
  providerModels,
  additionalCapabilities = [],
  additionalCapabilityHandlers = {},
  createIdentityProof,
  allowedOrigins,
  host = "127.0.0.1",
  port = 43821,
  allowedHosts,
  tls = null,
  idleTimeoutMs = 5 * 60 * 1000,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof createIdentityProof !== "function") {
    throw new TypeError("Le signataire de preuve d'identité machine pAIllasse est obligatoire.");
  }
  if (!Array.isArray(providerModels) || providerModels.length < 1) {
    throw new TypeError("Au moins un modèle fournisseur administré est requis.");
  }
  const vault = createEncryptedSecretVault({ filePath: vaultPath, idleTimeoutMs });
  if (initializeVault) await vault.initialize(vaultPassphrase);
  else await vault.unlock(vaultPassphrase);

  try {
    const manifest = buildManifest(providerModels, additionalCapabilities);
    const providerHandlers = createProviderCapabilityHandlers({
      vault, models: providerModels, fetchImpl
    });
    const capabilityHandlers = Object.freeze({
      ...providerHandlers,
      ...additionalCapabilityHandlers
    });
    const sessionAuthority = createLocalSessionAuthority({
      allowedOrigins, principalIdentityId: identity?.ownerIdentityId
    });
    const handler = createGatewayRequestHandler({
      identity,
      getManifest: async () => manifest,
      createIdentityProof,
      authenticateRequest: request => sessionAuthority.authenticateRequest(request),
      capabilityHandlers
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
