import { normalizeCapabilityId } from "./gateway-capabilities.js";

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
  const baseUrl = normalizeBaseUrl(endpoint);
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
      const contentLength = Number(response.headers?.get?.("content-length"));
      if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
        trace({ type: "gateway.request.response-too-large", operation, durationMs: Date.now() - startedAt });
        throw new RangeError("Réponse de gateway supérieure à la limite autorisée.");
      }
      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > maxResponseBytes) {
        throw new RangeError("Réponse de gateway supérieure à la limite autorisée.");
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
