import { machineResourceId } from "../identity/resource-ids.js";
import { verifyMachineIdentityProof } from "../collaboration/machine-identity.js";
import {
  discoverGateway,
  trustGateway,
  beginGatewayConnection,
  markGatewayConnected,
  authenticateGateway,
  publishGatewayManifest,
  grantGatewayCapability,
  setGatewayRoute,
  disconnectGateway
} from "./registry.js";
import { readGatewayManifest } from "./client.js";
import { pairGatewaySession } from "./local-pairing.js";

const MACHINE_ID = /^machine:[a-f0-9]{64}$/;
const LOCAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

function normalizeEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError("Endpoint de gateway invalide."); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = host === "127.0.0.1" || host === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Une gateway distante doit utiliser HTTPS ; HTTP est réservé à loopback littéral.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Endpoint de gateway contenant des champs interdits.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

async function readJson(response, label, maxBytes = 262_144) {
  if (!response.ok) throw new Error(label + " (HTTP " + response.status + ").");
  const declared = response.headers?.get?.("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    throw new RangeError("Réponse d'identité gateway trop volumineuse.");
  }
  let raw;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new RangeError("Réponse d'identité gateway trop volumineuse.");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } else {
    raw = await response.text();
    if (new TextEncoder().encode(raw).byteLength > maxBytes) {
      throw new RangeError("Réponse d'identité gateway trop volumineuse.");
    }
  }
  try { return JSON.parse(raw); }
  catch { throw new Error(label + " : JSON invalide."); }
}

function nonce() {
  if (typeof globalThis.crypto?.randomUUID !== "function") throw new Error("Web Crypto randomUUID requis.");
  return globalThis.crypto.randomUUID();
}

export async function discoverPersonalGateway(endpoint, {
  fetchImpl = globalThis.fetch
} = {}) {
  const baseUrl = normalizeEndpoint(endpoint);
  if (typeof fetchImpl !== "function") throw new TypeError("fetch gateway indisponible.");
  const origin = new URL(baseUrl).origin;
  const metadataResponse = await fetchImpl(origin + "/.well-known/paillasse-gateway", {
    method: "GET", headers: { Accept: "application/json" },
    credentials: "omit", cache: "no-store", redirect: "error"
  });
  const metadata = await readJson(metadataResponse, "Découverte de gateway impossible");
  if (metadata.protocol !== "paillasse-gateway" || metadata.protocolVersion !== 1 ||
      typeof metadata.machineId !== "string" || !MACHINE_ID.test(metadata.machineId) ||
      typeof metadata.localId !== "string" || !LOCAL_ID.test(metadata.localId) ||
      metadata.gatewayId !== machineResourceId(metadata.machineId, "gateway", metadata.localId) ||
      typeof metadata.ownerIdentityId !== "string" || !metadata.ownerIdentityId.trim() ||
      typeof metadata.name !== "string" || !metadata.name.trim() ||
      typeof metadata.basePath !== "string" ||
      (metadata.basePath && (!metadata.basePath.startsWith("/") ||
        metadata.basePath.includes("..") || metadata.basePath.includes("?") || metadata.basePath.includes("#")))) {
    throw new Error("Métadonnées publiques de gateway invalides.");
  }
  if (baseUrl !== origin + metadata.basePath.replace(/\/$/, "")) {
    throw new Error("L'endpoint saisi ne correspond pas au basePath annoncé par la gateway.");
  }
  const challengeNonce = nonce();
  const proofResponse = await fetchImpl(baseUrl + "/v1/identity/proof", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      protocolVersion: 1, nonce: challengeNonce,
      endpoint: baseUrl, gatewayId: metadata.gatewayId
    }),
    credentials: "omit", cache: "no-store", redirect: "error"
  });
  const proofEnvelope = await readJson(proofResponse, "Preuve d'identité de gateway invalide");
  const proof = proofEnvelope.proof;
  const signed = proof?.payload?.payload;
  if (!proof || !await verifyMachineIdentityProof(proof) ||
      proof.machineId !== metadata.machineId || proof.identityId !== metadata.ownerIdentityId ||
      signed?.nonce !== challengeNonce || signed?.endpoint !== baseUrl ||
      signed?.gatewayId !== metadata.gatewayId || signed?.machineId !== metadata.machineId ||
      signed?.ownerIdentityId !== metadata.ownerIdentityId) {
    throw new Error("La preuve cryptographique ne lie pas l'endpoint, la machine et le propriétaire annoncés.");
  }
  return Object.freeze({
    endpoint: baseUrl,
    gatewayId: metadata.gatewayId,
    machineId: metadata.machineId,
    localId: metadata.localId,
    ownerIdentityId: metadata.ownerIdentityId,
    name: metadata.name,
    identityProof: proof
  });
}

/**
 * Discover, verify, trust, pair and authenticate a personal gateway.
 * The returned session token remains in memory; no grant is created automatically.
 */
export async function connectPersonalGateway(db, productId, {
  endpoint,
  pairingCode,
  fetchImpl = globalThis.fetch,
  now = Date.now
} = {}) {
  if (!db || typeof db.transaction !== "function") throw new TypeError("Base de données pAIllasse requise.");
  if (typeof productId !== "string" || !productId.trim()) throw new TypeError("productId requis.");
  if (typeof now !== "function") throw new TypeError("Horloge invalide.");
  const discovered = await discoverPersonalGateway(endpoint, { fetchImpl });
  let gateway = null;
  let session = null;
  try {
    gateway = await discoverGateway(db, productId, {
      machineId: discovered.machineId,
      localId: discovered.localId,
      endpoint: discovered.endpoint,
      name: discovered.name,
      ownerIdentityId: discovered.ownerIdentityId,
      identityProof: discovered.identityProof
    }, { now: now() });
    await trustGateway(db, productId, gateway.gatewayId, {
      verifyIdentityProof: async challenge => {
        const proof = challenge.identityProof;
        const payload = proof?.payload?.payload;
        return challenge.gatewayId === discovered.gatewayId &&
          challenge.machineId === discovered.machineId &&
          challenge.ownerIdentityId === discovered.ownerIdentityId &&
          challenge.endpoints.includes(discovered.endpoint) &&
          await verifyMachineIdentityProof(proof) &&
          proof.machineId === challenge.machineId &&
          proof.identityId === challenge.ownerIdentityId &&
          payload?.gatewayId === challenge.gatewayId &&
          payload?.endpoint === discovered.endpoint;
      }
    });
    await disconnectGateway(db, productId, gateway.gatewayId);
    await beginGatewayConnection(db, productId, gateway.gatewayId);
    await markGatewayConnected(db, productId, gateway.gatewayId);

    session = await pairGatewaySession({
      endpoint: discovered.endpoint, pairingCode, fetchImpl, now
    });
    let manifestSnapshot = null;
    await authenticateGateway(db, productId, gateway.gatewayId, {
      authenticate: async () => {
        session.getSessionToken();
        manifestSnapshot = await readGatewayManifest({
          mode: "gateway",
          gatewayId: discovered.gatewayId,
          machineId: discovered.machineId,
          ownerIdentityId: discovered.ownerIdentityId,
          endpoints: [discovered.endpoint]
        }, {
          getSessionToken: () => session.getSessionToken(),
          fetchImpl,
          now: now()
        });
        return manifestSnapshot.verified === true;
      }
    });
    const updated = await publishGatewayManifest(db, productId, gateway.gatewayId,
      manifestSnapshot.manifest, { verifyManifest: async () => manifestSnapshot.verified === true });

    async function authorizeCapability(capabilityId, { scope = "client", maxManifestAgeMs = 5 * 60 * 1000, selectedModelId = null } = {}) {
      const descriptor = manifestSnapshot.manifest.capabilities.find(item => item.id === capabilityId);
      if (!descriptor) throw new Error("Capacité absente du manifeste authentifié.");
      if (descriptor.models.length && !selectedModelId) throw new Error("Sélectionnez un modèle exact avant de router cette capacité.");
      if (selectedModelId && !descriptor.models.some(model => model.id === selectedModelId)) {
        throw new Error("Le modèle sélectionné n'appartient pas au catalogue authentifié.");
      }
      const grantId = nonce();
      const granted = await grantGatewayCapability(db, productId, gateway.gatewayId, capabilityId, {
        grantId, scope, now: now(), maxManifestAgeMs
      });
      try {
        await setGatewayRoute(db, productId, capabilityId, {
          mode: "gateway", gatewayId: gateway.gatewayId, selectedModelId
        });
      } catch (error) {
        await revokeGatewayCapability(db, productId, gateway.gatewayId, capabilityId).catch(() => {});
        throw error;
      }
      return Object.freeze({ gateway: granted, grantId, capabilityId });
    }

    async function disconnect() {
      const revoked = await session.revoke().catch(() => false);
      await disconnectGateway(db, productId, gateway.gatewayId);
      return Object.freeze({ sessionRevoked: revoked, disconnected: true });
    }

    return Object.freeze({
      gateway: updated,
      session,
      manifest: manifestSnapshot.manifest,
      authorizeCapability,
      disconnect
    });
  } catch (error) {
    if (session) await session.revoke().catch(() => {});
    if (gateway) await disconnectGateway(db, productId, gateway.gatewayId).catch(() => {});
    throw error;
  }
}
