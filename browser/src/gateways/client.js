import { normalizeCapabilityId, normalizeGatewayManifest, digestJson } from "./gateway-capabilities.js";
import { verifyMachineIdentityProof } from "../collaboration/machine-identity.js";
import { listGateways, publishGatewayManifest } from "./registry.js";

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/;

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

function normalizeBaseUrl(value) {
  let url;
  try { url = new URL(requireText(value, "endpoint", 2048)); }
  catch { throw new TypeError("Endpoint de gateway invalide."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Une gateway distante doit utiliser HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Endpoint de gateway contenant des informations interdites.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

async function readBoundedResponseText(response, maxBytes) {
  const declaredLength = response.headers?.get?.("content-length");
  if (declaredLength !== null && declaredLength !== undefined &&
      /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    throw new RangeError("Réponse de gateway supérieure à la limite autorisée.");
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new RangeError("Réponse de gateway supérieure à la limite autorisée.");
    }
    return text;
  }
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
        throw new RangeError("Réponse de gateway supérieure à la limite autorisée.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function safeJson(value, label) {
  try { return JSON.stringify(value); }
  catch { throw new TypeError(label + " doit être sérialisable en JSON."); }
}

export function createGatewayClient({
  endpoint,
  fetchImpl = globalThis.fetch,
  getSessionToken,
  onTrace = () => {},
  maxResponseBytes = 8 * 1024 * 1024
} = {}) {
  const configuredBaseUrl = endpoint == null ? null : normalizeBaseUrl(endpoint);
  if (typeof fetchImpl !== "function") throw new TypeError("fetch est indisponible.");
  if (typeof getSessionToken !== "function") throw new TypeError("getSessionToken est obligatoire.");
  if (typeof onTrace !== "function") throw new TypeError("onTrace doit être une fonction.");
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 64 * 1024 * 1024) {
    throw new TypeError("Limite de réponse invalide.");
  }

  return Object.freeze({
    async invoke(route, { operation, input, requestId, signal } = {}) {
      const capabilityId = normalizeCapabilityId(route?.capabilityId);
      if (route?.mode !== "gateway" || route.ready !== true ||
          typeof route.gatewayId !== "string" || !route.gatewayId.startsWith("gateway:") ||
          typeof route.machineId !== "string" || !/^machine:[a-f0-9]{64}$/.test(route.machineId)) {
        throw new Error("Une route gateway authentifiée et prête est requise.");
      }
      const advertisedEndpoints = Array.isArray(route.endpoints)
        ? route.endpoints.map(normalizeBaseUrl) : [];
      if (configuredBaseUrl && advertisedEndpoints.length && !advertisedEndpoints.includes(configuredBaseUrl)) {
        throw new Error("L'endpoint configuré n'appartient pas aux endpoints vérifiés de cette gateway.");
      }
      const baseUrl = configuredBaseUrl || advertisedEndpoints[0];
      if (!baseUrl) throw new Error("Aucun endpoint vérifié n'est disponible pour cette gateway.");
      const normalizedRequestId = requireText(requestId, "requestId", 128);
      if (!REQUEST_ID.test(normalizedRequestId)) throw new TypeError("requestId doit être un identifiant stable.");
      const normalizedOperation = requireText(operation, "operation", 80);
      if (!/^[a-z][a-z0-9-]*$/.test(normalizedOperation)) throw new TypeError("Opération de capacité invalide.");
      const contractVersion = requireText(route.contractVersion, "contractVersion", 80);
      if (!VERSION.test(contractVersion)) throw new TypeError("Version de contrat invalide.");
      const manifestRevision = requireText(route.manifestRevision, "manifestRevision", 80);
      const modelId = route.models?.length ? requireText(route.selectedModelId, "selectedModelId", 256) : null;
      if (modelId && !route.models.some(model => model.id === modelId)) {
        throw new Error("Le modèle sélectionné n'appartient pas au catalogue exact de cette gateway.");
      }
      const payload = {
        protocolVersion: 1, requestId: normalizedRequestId, operation,
        contractVersion, manifestRevision, ...(modelId ? { modelId } : {}), input
      };
      safeJson(payload, "input");
      const token = requireText(await getSessionToken(route.gatewayId), "jeton de session", 8192);
      const startedAt = Date.now();
      const trace = event => { try { onTrace(Object.freeze({
        ...event, gatewayId: route.gatewayId, machineId: route.machineId,
        capabilityId, requestId: normalizedRequestId, at: Date.now()
      })); } catch {} };
      trace({ type: "gateway.request.started", operation });
      let response;
      try {
        response = await fetchImpl(baseUrl + "/v1/capabilities/" + encodeURIComponent(capabilityId) + "/invoke", {
          method: "POST",
          headers: {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
            "Idempotency-Key": normalizedRequestId
          },
          body: JSON.stringify(payload),
          signal,
          credentials: "omit",
          cache: "no-store",
          redirect: "error"
        });
      } catch (error) {
        trace({ type: "gateway.request.transport-failed", operation, durationMs: Date.now() - startedAt });
        throw error;
      }
      let text;
      try { text = await readBoundedResponseText(response, maxResponseBytes); }
      catch (error) {
        trace({ type: "gateway.request.response-too-large", operation, durationMs: Date.now() - startedAt });
        throw error;
      }
      let envelope;
      try { envelope = JSON.parse(text); }
      catch { throw new Error("Réponse JSON de gateway invalide."); }
      if (!response.ok || envelope?.protocolVersion !== 1 ||
          envelope.requestId !== normalizedRequestId ||
          !["succeeded", "failed"].includes(envelope.status)) {
        trace({ type: "gateway.request.rejected", operation, httpStatus: response.status, durationMs: Date.now() - startedAt });
        throw new Error("La gateway a refusé la requête ou renvoyé une enveloppe de réponse invalide.");
      }
      if (envelope.status === "failed") {
        const error = new Error(typeof envelope.error?.message === "string"
          ? envelope.error.message.slice(0, 1000) : "Échec de l'opération distante.");
        error.code = typeof envelope.error?.code === "string" ? envelope.error.code.slice(0, 80) : "GATEWAY_OPERATION_FAILED";
        error.retryable = envelope.error?.retryable === true;
        trace({ type: "gateway.request.failed", operation, errorCode: error.code, durationMs: Date.now() - startedAt });
        throw error;
      }
      trace({ type: "gateway.request.succeeded", operation, durationMs: Date.now() - startedAt });
      return Object.freeze({
        requestId: normalizedRequestId, gatewayId: route.gatewayId,
        machineId: route.machineId, capabilityId, result: envelope.result
      });
    }
  });
}

function createChallengeNonce() {
  if (!globalThis.crypto?.randomUUID) throw new Error("Web Crypto est requis.");
  return globalThis.crypto.randomUUID();
}

export async function readGatewayManifest(route, {
  getSessionToken,
  fetchImpl = globalThis.fetch,
  now = Date.now()
} = {}) {
  if (route?.mode !== "gateway" || typeof route.gatewayId !== "string" ||
      typeof route.machineId !== "string" || typeof route.ownerIdentityId !== "string" ||
      !Array.isArray(route.endpoints) || !route.endpoints.length) {
    throw new TypeError("Identité et endpoint de gateway requis.");
  }
  if (typeof getSessionToken !== "function" || typeof fetchImpl !== "function") {
    throw new TypeError("Adaptateurs de session et de transport requis.");
  }
  const endpoint = normalizeBaseUrl(route.endpoints[0]);
  const token = requireText(await getSessionToken(route.gatewayId), "jeton de session", 8192);
  const nonce = createChallengeNonce();
  const response = await fetchImpl(endpoint + "/v1/manifest", {
    method: "GET",
    headers: {
      "Accept": "application/json",
      "Authorization": "Bearer " + token,
      "X-Paillasse-Challenge": nonce
    },
    credentials: "omit", cache: "no-store", redirect: "error"
  });
  if (!response.ok) throw new Error("Lecture du manifeste gateway impossible.");
  let raw;
  try { raw = await readBoundedResponseText(response, 262_144); }
  catch { throw new Error("Manifeste gateway supérieur à la limite autorisée."); }
  let envelope;
  try { envelope = JSON.parse(raw); }
  catch { throw new Error("Enveloppe de manifeste gateway invalide."); }
  const manifest = normalizeGatewayManifest(envelope.manifest);
  const proof = envelope.proof;
  if (!proof || !await verifyMachineIdentityProof(proof)) {
    throw new Error("Signature machine du manifeste invalide.");
  }
  const payload = proof.payload?.payload;
  const digest = await digestJson(manifest);
  if (proof.machineId !== route.machineId || proof.identityId !== route.ownerIdentityId ||
      payload?.purpose !== "gateway-manifest" || payload.gatewayId !== route.gatewayId ||
      payload.nonce !== nonce || payload.manifestRevision !== manifest.manifestRevision ||
      payload.manifestDigest !== digest || !Number.isSafeInteger(payload.issuedAt) ||
      !Number.isSafeInteger(payload.expiresAt) || payload.issuedAt > now + 30_000 ||
      payload.expiresAt <= now || payload.expiresAt - payload.issuedAt > 60_000) {
    throw new Error("Le manifeste signé ne correspond pas à la gateway, au défi ou à sa révision.");
  }
  return Object.freeze({ manifest, digest, verified: true, issuedAt: payload.issuedAt });
}

export async function refreshGatewayManifest(db, productId, gatewayId, {
  getSessionToken,
  fetchImpl = globalThis.fetch,
  now = Date.now()
} = {}) {
  const gateway = (await listGateways(db, productId)).find(item => item.gatewayId === gatewayId);
  if (!gateway) throw new Error("Gateway inconnue.");
  if (gateway.trustStatus !== "trusted" || gateway.connectionStatus !== "authenticated") {
    throw new Error("La gateway doit être de confiance et authentifiée avant l'actualisation du manifeste.");
  }
  const snapshot = await readGatewayManifest({
    mode: "gateway", gatewayId: gateway.gatewayId, machineId: gateway.machineId,
    ownerIdentityId: gateway.ownerIdentityId, endpoints: gateway.endpoints
  }, { getSessionToken, fetchImpl, now });
  const updated = await publishGatewayManifest(db, productId, gatewayId, snapshot.manifest, {
    verifyManifest: async () => snapshot.verified === true
  });
  return Object.freeze({ gateway: updated, digest: snapshot.digest, issuedAt: snapshot.issuedAt });
}
