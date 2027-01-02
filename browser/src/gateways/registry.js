import { getSetting, putSetting } from "../storage/indexeddb.js";
import { machineResourceId } from "../identity/resource-ids.js";
import { normalizeGatewayManifest } from "./gateway-capabilities.js";

export const GATEWAY_REGISTRY_KEY = "gateways:registry:v1";
export const GATEWAY_ROUTES_KEY = "gateways:routes:v1";

const MACHINE_ID = /^machine:[a-f0-9]{64}$/;
const LOCAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const TRUST_STATES = new Set(["discovered", "trusted", "revoked"]);
const CONNECTION_STATES = new Set(["disconnected", "connecting", "connected", "authenticated"]);

const writeQueues = new WeakMap();

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

function normalizeEndpoint(value) {
  let url;
  try { url = new URL(requireText(value, "URL de gateway", 2048)); }
  catch { throw new TypeError("URL de gateway invalide."); }
  const loopback = ["127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Une gateway distante doit utiliser HTTPS ; HTTP est réservé à la boucle locale.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("L'URL de gateway ne doit contenir ni identifiants, ni paramètres, ni fragment.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

function serializeGateway(gateway) {
  return Object.freeze({
    ...gateway,
    endpoints: Object.freeze([...gateway.endpoints]),
    manifest: gateway.manifest ? Object.freeze({
      ...gateway.manifest,
      capabilities: Object.freeze([...gateway.manifest.capabilities])
    }) : null
  });
}

async function mutateSetting(db, productId, settingKey, normalize, mutate) {
  let queue = writeQueues.get(db);
  if (!queue) {
    queue = new Map();
    writeQueues.set(db, queue);
  }
  const key = productId + ":" + settingKey;
  const previous = queue.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    const current = await getSetting(db, productId, settingKey);
    const updated = await mutate(normalize(current));
    await putSetting(db, productId, settingKey, updated);
    return updated;
  });
  queue.set(key, next);
  try { return await next; }
  finally { if (queue.get(key) === next) queue.delete(key); }
}

async function mutateRegistry(db, productId, mutate) {
  return mutateSetting(db, productId, GATEWAY_REGISTRY_KEY,
    current => Array.isArray(current) ? current : [], mutate);
}

export async function listGateways(db, productId) {
  const stored = await getSetting(db, productId, GATEWAY_REGISTRY_KEY);
  return Object.freeze((Array.isArray(stored) ? stored : []).map(serializeGateway));
}

export async function discoverGateway(db, productId, input, { now = Date.now() } = {}) {
  const machineId = requireText(input?.machineId, "machineId");
  if (!MACHINE_ID.test(machineId)) throw new TypeError("Identité machine de gateway invalide.");
  const localId = requireText(input?.localId, "localId", 120);
  if (!LOCAL_ID.test(localId)) throw new TypeError("Identifiant local de gateway invalide.");
  const gatewayId = machineResourceId(machineId, "gateway", localId);
  const endpoint = normalizeEndpoint(input.endpoint);
  const name = requireText(input.name || localId, "nom de gateway", 80);
  const ownerIdentityId = input.ownerIdentityId == null ? null : requireText(input.ownerIdentityId, "ownerIdentityId");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Horodatage de découverte invalide.");
  let result;
  await mutateRegistry(db, productId, registry => {
    const existing = registry.find(item => item.gatewayId === gatewayId);
    if (existing && existing.machineId !== machineId) throw new Error("Identité de gateway revendiquée par une autre machine.");
    if (existing?.trustStatus === "trusted" && existing.ownerIdentityId !== ownerIdentityId) {
      throw new Error("Le propriétaire d'une gateway de confiance ne peut pas être remplacé par une simple annonce.");
    }
    if (existing?.trustStatus === "trusted" && !existing.endpoints.includes(endpoint)) {
      throw new Error("Un nouvel endpoint de gateway doit être vérifié avant d'être ajouté à une identité de confiance.");
    }
    if (existing?.trustStatus === "revoked") throw new Error("Une gateway révoquée ne peut pas être réintroduite par une simple annonce.");
    const gateway = {
      gatewayId, machineId, localId, name, ownerIdentityId,
      endpoints: [...new Set([...(existing?.endpoints || []), endpoint])],
      identityProof: existing?.trustStatus === "trusted"
        ? existing.identityProof : input.identityProof || existing?.identityProof || null,
      trustStatus: existing?.trustStatus || "discovered",
      connectionStatus: existing?.connectionStatus || "disconnected",
      identityVerifiedAt: existing?.identityVerifiedAt || null,
      authenticatedAt: existing?.authenticatedAt || null,
      manifest: existing?.manifest || null,
      manifestObservedAt: existing?.manifestObservedAt || null,
      grants: existing?.grants || [],
      discoveredAt: existing?.discoveredAt || now,
      observedAt: now,
      revokedAt: null
    };
    result = gateway;
    return [...registry.filter(item => item.gatewayId !== gatewayId), gateway];
  });
  return serializeGateway(result);
}

export async function trustGateway(db, productId, gatewayId, { verifyIdentityProof } = {}) {
  if (typeof verifyIdentityProof !== "function") throw new TypeError("La vérification de preuve machine est obligatoire.");
  let result;
  await mutateRegistry(db, productId, async registry => {
    const gateway = registry.find(item => item.gatewayId === gatewayId);
    if (!gateway) throw new Error("Gateway inconnue.");
    if (gateway.trustStatus === "revoked") throw new Error("Gateway révoquée.");
    const verified = await verifyIdentityProof({
      gatewayId: gateway.gatewayId,
      machineId: gateway.machineId,
      localId: gateway.localId,
      ownerIdentityId: gateway.ownerIdentityId,
      endpoints: [...gateway.endpoints],
      identityProof: gateway.identityProof
    });
    if (verified !== true) throw new Error("La preuve cryptographique de la gateway n'a pas été validée.");
    result = { ...gateway, trustStatus: "trusted", identityVerifiedAt: Date.now() };
    return registry.map(item => item.gatewayId === gatewayId ? result : item);
  });
  return serializeGateway(result);
}

export async function beginGatewayConnection(db, productId, gatewayId) {
  return updateGateway(db, productId, gatewayId, gateway => {
    if (gateway.trustStatus !== "trusted") throw new Error("Seule une gateway de confiance peut être connectée.");
    if (gateway.connectionStatus !== "disconnected") throw new Error("La gateway n'est pas déconnectée.");
    return { ...gateway, connectionStatus: "connecting", authenticatedAt: null, manifest: null, manifestObservedAt: null };
  });
}

export async function markGatewayConnected(db, productId, gatewayId) {
  return updateGateway(db, productId, gatewayId, gateway => {
    if (gateway.trustStatus !== "trusted" || gateway.connectionStatus !== "connecting") {
      throw new Error("Transition vers connected interdite.");
    }
    return { ...gateway, connectionStatus: "connected" };
  });
}

export async function authenticateGateway(db, productId, gatewayId, { authenticate } = {}) {
  if (typeof authenticate !== "function") throw new TypeError("Un adaptateur d'authentification de session est obligatoire.");
  return updateGatewayAsync(db, productId, gatewayId, async gateway => {
    if (gateway.trustStatus !== "trusted" || gateway.connectionStatus !== "connected") {
      throw new Error("La gateway doit être connectée et de confiance avant authentification.");
    }
    const accepted = await authenticate({
      gatewayId: gateway.gatewayId, machineId: gateway.machineId,
      endpoints: [...gateway.endpoints], ownerIdentityId: gateway.ownerIdentityId
    });
    if (accepted !== true) throw new Error("Authentification de gateway refusée.");
    return { ...gateway, connectionStatus: "authenticated", authenticatedAt: Date.now() };
  });
}

export async function publishGatewayManifest(db, productId, gatewayId, input, { verifyManifest } = {}) {
  if (typeof verifyManifest !== "function") throw new TypeError("La vérification du manifeste de capacités est obligatoire.");
  const manifest = normalizeGatewayManifest(input);
  return updateGatewayAsync(db, productId, gatewayId, async gateway => {
    if (gateway.trustStatus !== "trusted" || gateway.connectionStatus !== "authenticated") {
      throw new Error("Un manifeste ne peut être accepté que depuis une session authentifiée.");
    }
    if (await verifyManifest({ gatewayId, machineId: gateway.machineId, manifest }) !== true) {
      throw new Error("Le manifeste de capacités n'a pas été authentifié.");
    }
    const compatibleCapabilityIds = new Set(manifest.capabilities.map(item => item.id + ":" + item.contractVersion));
    const grants = gateway.grants.filter(grant =>
      compatibleCapabilityIds.has(grant.capabilityId + ":" + grant.contractVersion));
    return { ...gateway, manifest, grants, manifestObservedAt: Date.now() };
  });
}

export async function grantGatewayCapability(db, productId, gatewayId, capabilityId, {
  grantId, scope = "client", now = Date.now(), maxManifestAgeMs = 5 * 60 * 1000
} = {}) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(maxManifestAgeMs) || maxManifestAgeMs < 1) {
    throw new TypeError("Paramètres de fraîcheur du manifeste invalides.");
  }
  return updateGateway(db, productId, gatewayId, gateway => {
    const manifestAge = now - gateway.manifestObservedAt;
    if (gateway.trustStatus !== "trusted" || gateway.connectionStatus !== "authenticated" ||
        !Number.isSafeInteger(gateway.manifestObservedAt) ||
        manifestAge < -30_000 || manifestAge > maxManifestAgeMs ||
        !gateway.manifest?.capabilities.some(item => item.id === capabilityId)) {
      throw new Error("Impossible d'autoriser une capacité : session authentifiée et manifeste frais requis.");
    }
    const descriptor = gateway.manifest.capabilities.find(item => item.id === capabilityId);
    const grant = {
      capabilityId, contractVersion: descriptor.contractVersion,
      grantId: requireText(grantId, "grantId"),
      scope: requireText(scope, "scope", 120), grantedAt: Date.now()
    };
    return { ...gateway, grants: [...gateway.grants.filter(item => item.capabilityId !== capabilityId), grant] };
  });
}

export async function revokeGatewayCapability(db, productId, gatewayId, capabilityId) {
  return updateGateway(db, productId, gatewayId, gateway => ({
    ...gateway,
    grants: gateway.grants.filter(item => item.capabilityId !== capabilityId)
  }));
}

export async function revokeGateway(db, productId, gatewayId) {
  return updateGateway(db, productId, gatewayId, gateway => ({
    ...gateway, trustStatus: "revoked", connectionStatus: "disconnected",
    authenticatedAt: null, grants: [], revokedAt: Date.now()
  }));
}

export async function disconnectGateway(db, productId, gatewayId) {
  return updateGateway(db, productId, gatewayId, gateway => {
    if (gateway.connectionStatus === "disconnected") return gateway;
    return { ...gateway, connectionStatus: "disconnected", authenticatedAt: null, manifest: null, manifestObservedAt: null };
  });
}

export async function setGatewayRoute(db, productId, capabilityId, route) {
  const capability = requireText(capabilityId, "capabilityId", 120);
  let target;
  if (route?.mode === "direct") {
    target = { mode: "direct", providerId: route.providerId == null ? null : requireText(route.providerId, "providerId") };
  } else if (route?.mode === "gateway") {
    const gatewayId = requireText(route.gatewayId, "gatewayId");
    const gateways = await listGateways(db, productId);
    const gateway = gateways.find(item => item.gatewayId === gatewayId);
    const descriptor = gateway?.manifest?.capabilities.find(item => item.id === capability);
    if (!gateway) throw new Error("Gateway inconnue.");
    const selectedModelId = route.selectedModelId == null ? null : requireText(route.selectedModelId, "selectedModelId", 256);
    if (selectedModelId && (!descriptor || !descriptor.models.some(model => model.id === selectedModelId))) {
      throw new Error("Le modèle sélectionné n'appartient pas au catalogue courant de cette gateway.");
    }
    target = { mode: "gateway", gatewayId, selectedModelId };
  } else {
    throw new TypeError("Route de capacité invalide.");
  }
  const next = await mutateSetting(db, productId, GATEWAY_ROUTES_KEY,
    current => current && typeof current === "object" && !Array.isArray(current) ? current : {},
    routes => ({ ...routes, [capability]: target }));
  return Object.freeze(next);
}

export async function getGatewayRouteSelection(db, productId, capabilityId) {
  const capability = requireText(capabilityId, "capabilityId", 120);
  const routes = await getSetting(db, productId, GATEWAY_ROUTES_KEY);
  return Object.freeze(routes?.[capability] || { mode: "direct", providerId: null });
}

export async function resolveGatewayRoute(db, productId, capabilityId, {
  now = Date.now(), maxManifestAgeMs = 5 * 60 * 1000, gatewayId = null
} = {}) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(maxManifestAgeMs) || maxManifestAgeMs < 1) {
    throw new TypeError("Paramètres de fraîcheur du manifeste invalides.");
  }
  if (gatewayId !== null && (typeof gatewayId !== "string" || !gatewayId.trim())) {
    throw new TypeError("gatewayId explicite invalide.");
  }
  const routes = await getSetting(db, productId, GATEWAY_ROUTES_KEY);
  const configuredRoute = routes?.[capabilityId] || { mode: "direct", providerId: null };
  if (gatewayId === null && configuredRoute.mode === "direct") {
    return Object.freeze({ ...configuredRoute, capabilityId, ready: true });
  }
  const selectedGatewayId = gatewayId ?? configuredRoute.gatewayId;
  if (typeof selectedGatewayId !== "string" || !selectedGatewayId.trim()) {
    throw new Error("Aucune gateway explicite n'est disponible pour cette capacité.");
  }
  const gateways = await listGateways(db, productId);
  const gateway = gateways.find(item => item.gatewayId === selectedGatewayId);
  if (!gateway) throw new Error("Gateway sélectionnée introuvable.");
  const capability = gateway.manifest?.capabilities.find(item => item.id === capabilityId);
  const grant = gateway.grants.find(item => item.capabilityId === capabilityId);
  const manifestAge = now - gateway.manifestObservedAt;
  const manifestFresh = Number.isSafeInteger(gateway.manifestObservedAt) &&
    manifestAge >= -30_000 && manifestAge <= maxManifestAgeMs;
  const selectedModelId = configuredRoute.mode === "gateway" &&
    configuredRoute.gatewayId === selectedGatewayId ? configuredRoute.selectedModelId || null : null;
  const ready = gateway.trustStatus === "trusted" &&
    gateway.connectionStatus === "authenticated" && Boolean(
      capability && grant && grant.contractVersion === capability.contractVersion && manifestFresh
    );
  if (!ready) throw new Error("La route gateway n'est pas utilisable : confiance, connexion, catalogue ou autorisation manquante.");
  if (selectedModelId && !capability.models.some(model => model.id === selectedModelId)) {
    throw new Error("Le modèle sélectionné n'appartient plus au catalogue courant de la gateway.");
  }
  return Object.freeze({
    mode: "gateway", capabilityId, gatewayId: gateway.gatewayId, machineId: gateway.machineId,
    ownerIdentityId: gateway.ownerIdentityId,
    endpoints: gateway.endpoints, contractVersion: capability.contractVersion,
    models: capability.models, selectedModelId,
    grantId: grant.grantId, manifestRevision: gateway.manifest.manifestRevision,
    ready: true
  });
}

async function updateGateway(db, productId, gatewayId, transform) {
  return updateGatewayAsync(db, productId, gatewayId, transform);
}

async function updateGatewayAsync(db, productId, gatewayId, transform) {
  let result;
  await mutateRegistry(db, productId, async registry => {
    const gateway = registry.find(item => item.gatewayId === gatewayId);
    if (!gateway) throw new Error("Gateway inconnue.");
    result = await transform(gateway);
    return registry.map(item => item.gatewayId === gatewayId ? result : item);
  });
  return serializeGateway(result);
}
