const CAPABILITY_ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/;

export const GATEWAY_CAPABILITIES = Object.freeze([
  "llm-inference",
  "audio-transcription",
  "scoring",
  "proof-assistant",
  "model-verifier",
  "peer-discovery",
  "turn-relay",
  "document-storage"
]);

export const GATEWAY_CAPABILITY_CATALOG = Object.freeze(Object.fromEntries(
  GATEWAY_CAPABILITIES.map(id => [id, Object.freeze({
    id,
    contractVersion: "1.0.0",
    category: id === "llm-inference" || id === "audio-transcription" || id === "scoring"
      ? "inference" : id === "peer-discovery" || id === "turn-relay" ? "network" :
        id === "document-storage" ? "storage" : "verification"
  })])
));

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " doit être une chaîne non vide de " + max + " caractères maximum.");
  }
  return value.trim();
}

export function normalizeCapabilityId(value) {
  const id = requireText(value, "capabilityId", 120);
  if (!CAPABILITY_ID.test(id)) throw new TypeError("Identifiant de capacité invalide.");
  return id;
}

export function normalizeCapabilityDescriptor(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Descripteur de capacité invalide.");
  }
  const id = normalizeCapabilityId(input.id);
  const contractVersion = requireText(input.contractVersion || "1.0.0", "contractVersion", 80);
  if (!VERSION.test(contractVersion)) throw new TypeError("Version de contrat de capacité invalide.");
  const operations = input.operations ?? [];
  if (!Array.isArray(operations) || operations.length > 64 ||
      operations.some(item => typeof item !== "string" || !/^[a-z][a-z0-9-]{0,79}$/.test(item)) ||
      new Set(operations).size !== operations.length) {
    throw new TypeError("Liste d'opérations de capacité invalide.");
  }
  const models = input.models ?? [];
  if (!Array.isArray(models) || models.length > 500 ||
      models.some(item => !item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.id !== "string" || !item.id.trim() || item.id.length > 256 ||
        (item.label !== undefined && (typeof item.label !== "string" || item.label.length > 256))) ||
      new Set(models.map(item => item.id)).size !== models.length) {
    throw new TypeError("Catalogue de modèles de capacité invalide.");
  }
  return Object.freeze({
    id,
    contractVersion,
    operations: Object.freeze([...operations].sort()),
    models: Object.freeze(models.map(model => Object.freeze({
      id: model.id.trim(),
      ...(model.label ? { label: model.label.trim() } : {}),
      ...(model.revision ? { revision: requireText(String(model.revision), "model.revision", 80) } : {})
    }))),
    manifestRevision: requireText(String(input.manifestRevision || "1"), "manifestRevision", 80)
  });
}

export function normalizeGatewayManifest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      !Array.isArray(input.capabilities) || input.capabilities.length === 0) {
    throw new TypeError("Manifeste de gateway invalide ou sans capacité.");
  }
  const capabilities = input.capabilities.map(normalizeCapabilityDescriptor);
  const ids = capabilities.map(item => item.id);
  if (new Set(ids).size !== ids.length) throw new Error("Une gateway ne peut annoncer deux fois la même capacité.");
  return Object.freeze({
    protocol: "paillasse-gateway",
    protocolVersion: 1,
    manifestRevision: requireText(String(input.manifestRevision || "1"), "manifestRevision", 80),
    issuedAt: Number.isSafeInteger(input.issuedAt) && input.issuedAt >= 0 ? input.issuedAt : Date.now(),
    capabilities: Object.freeze(capabilities.sort((a, b) => a.id.localeCompare(b.id)))
  });
}

export function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Nombre non fini dans les données canoniques.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new TypeError("Valeur non sérialisable dans les données canoniques.");
}

export async function digestJson(value) {
  if (!globalThis.crypto?.subtle?.digest) throw new Error("Web Crypto SHA-256 est requis.");
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
