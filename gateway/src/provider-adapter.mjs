import { isIP } from "node:net";

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const SECRET_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const CAPABILITY_ID = /^[a-z][a-z0-9-]{0,79}$/;
const FORBIDDEN_INPUT_KEYS = new Set([
  "apikey", "authorization", "credential", "credentials",
  "baseurl", "endpoint", "url", "secret", "secretref", "providerkey"
]);

function requireText(value, label, max = 2048) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

function normalizeEndpoint(value) {
  let url;
  try { url = new URL(requireText(value, "endpoint")); }
  catch { throw new TypeError("Endpoint fournisseur invalide."); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" ||
    (isIP(host) === 4 && host.startsWith("127.")) ||
    (isIP(host) === 6 && host === "::1");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Un fournisseur distant doit utiliser HTTPS ; HTTP est réservé à loopback.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("L'endpoint fournisseur ne doit contenir ni identifiants, ni paramètres, ni fragment.");
  }
  return url.href;
}

function rejectCredentialFields(value, depth = 0) {
  if (depth > 24) throw new RangeError("Entrée fournisseur trop profondément imbriquée.");
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) rejectCredentialFields(item, depth + 1);
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase().replace(/[_-]/g, "");
    if (FORBIDDEN_INPUT_KEYS.has(normalizedKey)) {
      throw new Error("Le client ne peut pas fournir de credentials ni de destination amont.");
    }
    rejectCredentialFields(nested, depth + 1);
  }
}

function normalizeModel(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new TypeError("Entrée de catalogue fournisseur invalide.");
  }
  const id = requireText(entry.id, "modelId", 160);
  const capabilityId = requireText(entry.capabilityId, "capabilityId", 80);
  const upstreamModel = requireText(entry.upstreamModel, "upstreamModel", 256);
  if (!["llm-inference", "scoring"].includes(capabilityId)) {
    throw new Error("Cette première version du proxy ne prend en charge que llm-inference et scoring.");
  }
  const credentialRef = requireText(entry.credentialRef, "credentialRef", 160);
  if (!MODEL_ID.test(id) || !CAPABILITY_ID.test(capabilityId) || !SECRET_REF.test(credentialRef)) {
    throw new TypeError("Identifiant de modèle, capacité ou credentialRef invalide.");
  }
  const authHeader = entry.authHeader || "authorization";
  if (!["authorization", "x-api-key"].includes(authHeader)) {
    throw new Error("Schéma d'authentification fournisseur non pris en charge.");
  }
  const authScheme = authHeader === "authorization" ? (entry.authScheme || "Bearer") : null;
  if (authScheme !== null && !["Bearer"].includes(authScheme)) {
    throw new Error("Schéma Authorization non pris en charge.");
  }
  return Object.freeze({
    id, capabilityId, upstreamModel, credentialRef,
    endpoint: normalizeEndpoint(entry.endpoint),
    authHeader, authScheme,
    operation: entry.operation || (capabilityId === "llm-inference" ? "chat-completions" : "score")
  });
}

async function readJsonResponse(response, maxBytes) {
  const declared = response.headers?.get?.("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    throw new RangeError("Réponse du fournisseur trop volumineuse.");
  }
  const reader = response.body?.getReader?.();
  let text;
  if (!reader) {
    text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw new RangeError("Réponse du fournisseur trop volumineuse.");
  } else {
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new RangeError("Réponse du fournisseur trop volumineuse.");
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    text = Buffer.concat(chunks).toString("utf8");
  }
  try { return JSON.parse(text); }
  catch { throw new Error("Le fournisseur a retourné une réponse JSON invalide."); }
}

export function createProviderCapabilityHandlers({
  vault,
  models,
  fetchImpl = globalThis.fetch,
  maxResponseBytes = 8 * 1024 * 1024
} = {}) {
  if (!vault || typeof vault.withSecret !== "function") throw new TypeError("Coffre de credentials requis.");
  if (!Array.isArray(models) || models.length < 1 || models.length > 256) {
    throw new TypeError("Le catalogue administré doit contenir de 1 à 256 modèles.");
  }
  if (typeof fetchImpl !== "function") throw new TypeError("fetch fournisseur indisponible.");
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 64 * 1024 * 1024) {
    throw new TypeError("Limite de réponse fournisseur invalide.");
  }
  const catalogue = models.map(normalizeModel);
  if (new Set(catalogue.map(item => item.id)).size !== catalogue.length) {
    throw new Error("Les alias de modèles doivent être uniques.");
  }
  const handlers = Object.create(null);

  for (const capabilityId of new Set(catalogue.map(item => item.capabilityId))) {
    handlers[capabilityId] = Object.freeze({
      async invoke({ operation, input, modelId, signal } = {}) {
        const model = catalogue.find(item => item.id === modelId && item.capabilityId === capabilityId);
        if (!model) throw Object.assign(new Error("Modèle absent du catalogue de cette capacité."), { code: "MODEL_NOT_FOUND" });
        if (operation !== model.operation) {
          throw Object.assign(new Error("Opération incompatible avec le modèle publié."), { code: "OPERATION_NOT_ALLOWED" });
        }
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          throw new TypeError("Entrée de capacité invalide.");
        }
        rejectCredentialFields(input);
        const payload = capabilityId === "llm-inference"
          ? { ...input, model: model.upstreamModel }
          : { ...input, model: model.upstreamModel };
        const result = await vault.withSecret(model.credentialRef, async secret => {
          const headers = { "content-type": "application/json" };
          headers[model.authHeader] = model.authHeader === "authorization"
            ? model.authScheme + " " + secret
            : secret;
          let response;
          try {
            response = await fetchImpl(model.endpoint, {
              method: "POST",
              headers,
              body: JSON.stringify(payload),
              redirect: "error",
              signal
            });
          } catch {
            throw Object.assign(new Error("Connexion au fournisseur impossible."), {
              code: "UPSTREAM_CONNECTION_FAILED", retryable: true
            });
          }
          if (!response.ok) {
            throw Object.assign(new Error("Le fournisseur a refusé la requête."), {
              code: "UPSTREAM_REJECTED", retryable: response.status >= 500
            });
          }
          return readJsonResponse(response, maxResponseBytes);
        });
        return result;
      }
    });
  }
  return Object.freeze(handlers);
}
