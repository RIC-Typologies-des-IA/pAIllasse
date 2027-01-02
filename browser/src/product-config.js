import { INFERENCE_TASKS } from "./inference/contracts.js";

export const PRODUCT_SCHEMA_VERSION = 1;
export const PRODUCT_CACHE_NAME = "paillasse-products-v1";

const PRODUCT_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:[+-][0-9A-Za-z.-]+)?$/;
const INFERENCE_CAPABILITIES = new Set(["llm", "transcription", "scoring"]);
const SCORING_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

function rejectUnknownKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(label + " contient une propriété inconnue : " + key);
  }
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " doit être un objet JSON.");
  }
}

function requireString(value, label, { min = 0, max = 10000 } = {}) {
  if (typeof value !== "string" || value.length < min || value.length > max) {
    throw new TypeError(label + " doit être une chaîne de " + min + " à " + max + " caractères.");
  }
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export function validateProductConfiguration(input) {
  requireObject(input, "La configuration produit");
  rejectUnknownKeys(input, ["schemaVersion", "id", "version", "identity", "presentation", "content", "capabilities", "inference", "scoring", "prompts", "workflow", "collaboration"], "La configuration produit");
  if (input.schemaVersion !== PRODUCT_SCHEMA_VERSION) {
    throw new Error("Version de schéma produit non prise en charge : " + input.schemaVersion);
  }
  requireString(input.id, "id", { min: 3, max: 120 });
  if (!PRODUCT_ID.test(input.id)) throw new Error("Identifiant produit invalide : " + input.id);
  requireString(input.version, "version", { min: 5, max: 64 });
  if (!SEMVER.test(input.version)) throw new Error("Version produit invalide : " + input.version);

  requireObject(input.identity, "identity");
  rejectUnknownKeys(input.identity, ["title", "subtitle", "description", "locale"], "identity");
  requireString(input.identity.title, "identity.title", { min: 1, max: 100 });
  requireString(input.identity.subtitle, "identity.subtitle", { max: 160 });
  requireString(input.identity.description, "identity.description", { max: 500 });
  requireString(input.identity.locale, "identity.locale", { min: 2, max: 35 });

  if (input.presentation !== undefined) {
    requireObject(input.presentation, "presentation");
    rejectUnknownKeys(input.presentation, ["workspaceTitle", "laboratoryTitle", "navigation", "principles"], "presentation");
    for (const key of ["workspaceTitle", "laboratoryTitle"]) {
      if (input.presentation[key] !== undefined) requireString(input.presentation[key], "presentation." + key, { max: 160 });
    }
    if (input.presentation.navigation !== undefined) {
      requireObject(input.presentation.navigation, "presentation.navigation");
      rejectUnknownKeys(input.presentation.navigation, ["home", "prompts", "inference", "documents"], "presentation.navigation");
      for (const [key, value] of Object.entries(input.presentation.navigation)) {
        requireString(value, "presentation.navigation." + key, { min: 1, max: 120 });
      }
    }
    if (input.presentation.principles !== undefined) {
      if (!Array.isArray(input.presentation.principles) || input.presentation.principles.length > 6) {
        throw new TypeError("presentation.principles doit être un tableau de six éléments au maximum.");
      }
      for (const [index, principle] of input.presentation.principles.entries()) {
        requireObject(principle, "presentation.principles[]");
        rejectUnknownKeys(principle, ["title", "description"], "presentation.principles[]");
        requireString(principle.title, "presentation.principles[" + index + "].title", { min: 1, max: 120 });
        requireString(principle.description, "presentation.principles[" + index + "].description", { min: 1, max: 500 });
      }
    }
  }

  const capabilities = input.capabilities;
  requireObject(capabilities, "capabilities");
  rejectUnknownKeys(capabilities, ["inference", "experiments", "workflows", "collaboration", "annotations"], "capabilities");
  if (!Array.isArray(capabilities.inference)) throw new TypeError("capabilities.inference doit être un tableau.");
  const seenCapabilities = new Set();
  for (const capability of capabilities.inference) {
    if (!INFERENCE_CAPABILITIES.has(capability)) throw new Error("Capacité d'inférence inconnue : " + capability);
    if (seenCapabilities.has(capability)) throw new Error("Capacité d'inférence dupliquée : " + capability);
    seenCapabilities.add(capability);
  }
  for (const key of ["experiments", "workflows", "collaboration", "annotations"]) {
    if (typeof capabilities[key] !== "boolean") throw new TypeError("capabilities." + key + " doit être booléen.");
  }

  if (input.content !== undefined) {
    requireObject(input.content, "content");
    rejectUnknownKeys(input.content, ["welcome", "systemPrompt", "documents"], "content");
    if (input.content.welcome !== undefined) requireString(input.content.welcome, "content.welcome", { max: 10000 });
    if (input.content.systemPrompt !== undefined) requireString(input.content.systemPrompt, "content.systemPrompt", { max: 2048 });
    if (input.content.documents !== undefined) {
      if (!Array.isArray(input.content.documents)) throw new TypeError("content.documents doit être un tableau.");
      const ids = new Set();
      for (const document of input.content.documents) {
        requireObject(document, "content.documents[]");
        rejectUnknownKeys(document, ["id", "title", "url"], "content.documents[]");
        requireString(document.id, "content.documents[].id", { min: 1, max: 100 });
        requireString(document.title, "content.documents[].title", { min: 1, max: 200 });
        requireString(document.url, "content.documents[].url", { min: 1, max: 2048 });
        if (ids.has(document.id)) throw new Error("Identifiant de document dupliqué : " + document.id);
        ids.add(document.id);
      }
    }
  }

  if (input.inference !== undefined) {
    requireObject(input.inference, "inference");
    rejectUnknownKeys(input.inference, ["profiles"], "inference");
    if (input.inference.profiles !== undefined && !Array.isArray(input.inference.profiles)) {
      throw new TypeError("inference.profiles doit être un tableau.");
    }
    const profileIds = new Set();
    for (const profile of input.inference.profiles || []) {
      requireObject(profile, "inference.profiles[]");
      rejectUnknownKeys(profile, ["id", "task", "provider", "baseUrl", "model", "credentialRef"], "inference.profiles[]");
      requireString(profile.id, "inference.profiles[].id", { min: 1, max: 120 });
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(profile.id)) throw new Error("Identifiant de profil invalide : " + profile.id);
      if (profileIds.has(profile.id)) throw new Error("Identifiant de profil dupliqué : " + profile.id);
      profileIds.add(profile.id);
      if (!INFERENCE_TASKS.includes(profile.task)) throw new Error("Tâche de profil inconnue : " + profile.task);
      requireString(profile.provider, "inference.profiles[].provider", { min: 1, max: 100 });
      requireString(profile.baseUrl, "inference.profiles[].baseUrl", { min: 1, max: 2048 });
      const endpoint = new URL(profile.baseUrl);
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
      if (!["https:", "http:"].includes(endpoint.protocol) || (endpoint.protocol !== "https:" && !loopback) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw new Error("Endpoint de profil non autorisé : " + profile.id);
      }
      if (profile.model !== undefined) requireString(profile.model, "inference.profiles[].model", { max: 256 });
      if (profile.credentialRef !== undefined) requireString(profile.credentialRef, "inference.profiles[].credentialRef", { min: 1, max: 120 });
    }
  }

  if (input.scoring !== undefined) {
    requireObject(input.scoring, "scoring");
    rejectUnknownKeys(input.scoring, ["mode", "criteria"], "scoring");
    if (input.scoring.mode !== undefined && !["single-label", "multilabel"].includes(input.scoring.mode)) {
      throw new Error("Mode de scoring inconnu : " + input.scoring.mode);
    }
    const criteria = input.scoring.criteria ?? [];
    if (!Array.isArray(criteria)) throw new TypeError("scoring.criteria doit être un tableau.");
    const ids = new Set();
    for (const criterion of criteria) {
      requireObject(criterion, "scoring.criteria[]");
      rejectUnknownKeys(criterion, ["id", "label", "instructions", "description", "valueType", "scale", "allowedValues"], "scoring.criteria[]");
      requireString(criterion.id, "scoring.criteria[].id", { min: 1, max: 120 });
      if (!SCORING_ID.test(criterion.id)) throw new Error("Identifiant de critère invalide : " + criterion.id);
      requireString(criterion.label, "scoring.criteria[].label", { min: 1, max: 120 });
      requireString(criterion.instructions, "scoring.criteria[].instructions", { min: 1, max: 4000 });
      if (criterion.description !== undefined) requireString(criterion.description, "scoring.criteria[].description", { max: 1000 });
      const valueType = criterion.valueType || "number";
      if (!["number", "boolean", "category"].includes(valueType)) throw new Error("Type de valeur de scoring inconnu pour " + criterion.id);
      if (criterion.scale !== undefined) {
        requireObject(criterion.scale, "scoring.criteria[].scale");
        rejectUnknownKeys(criterion.scale, ["min", "max"], "scoring.criteria[].scale");
        if (valueType !== "number" || !Number.isFinite(criterion.scale.min) || !Number.isFinite(criterion.scale.max) || criterion.scale.min >= criterion.scale.max) {
          throw new Error("Échelle numérique invalide pour " + criterion.id);
        }
      }
      if (criterion.allowedValues !== undefined) {
        if (valueType !== "category" || !Array.isArray(criterion.allowedValues) || criterion.allowedValues.length === 0
          || criterion.allowedValues.some(value => typeof value !== "string" || !value.trim())
          || new Set(criterion.allowedValues).size !== criterion.allowedValues.length) {
          throw new Error("Valeurs catégorielles invalides pour " + criterion.id);
        }
      }
      if (valueType === "category" && criterion.allowedValues === undefined) throw new Error("Valeurs catégorielles requises pour " + criterion.id);
      if (ids.has(criterion.id)) throw new Error("Identifiant de critère dupliqué : " + criterion.id);
      ids.add(criterion.id);
    }
  }

  if (input.prompts !== undefined) {
    requireObject(input.prompts, "prompts");
    rejectUnknownKeys(input.prompts, ["defaultId", "items"], "prompts");
    if (!Array.isArray(input.prompts.items) || input.prompts.items.length === 0) throw new TypeError("prompts.items doit être un tableau non vide.");
    const promptIds = new Set();
    for (const prompt of input.prompts.items) {
      requireObject(prompt, "prompts.items[]");
      rejectUnknownKeys(prompt, ["id", "name", "description", "kind", "task", "content", "resourceUrl"], "prompts.items[]");
      requireString(prompt.id, "prompts.items[].id", { min: 1, max: 120 });
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(prompt.id)) throw new Error("Identifiant de prompt invalide : " + prompt.id);
      if (promptIds.has(prompt.id)) throw new Error("Identifiant de prompt dupliqué : " + prompt.id);
      promptIds.add(prompt.id);
      requireString(prompt.name, "prompts.items[].name", { min: 1, max: 160 });
      if (prompt.description !== undefined) requireString(prompt.description, "prompts.items[].description", { max: 1000 });
      if (prompt.kind !== "builtin") throw new Error("Les prompts du descripteur doivent être de type builtin.");
      if (prompt.task !== undefined && !["llm", "scoring"].includes(prompt.task)) throw new Error("Tâche de prompt inconnue : " + prompt.task);
      if (prompt.content !== undefined) requireString(prompt.content, "prompts.items[].content", { min: 1, max: 50000 });
      if (prompt.resourceUrl !== undefined) requireString(prompt.resourceUrl, "prompts.items[].resourceUrl", { min: 1, max: 2048 });
      if (prompt.content === undefined && prompt.resourceUrl === undefined) throw new Error("Un prompt doit fournir content ou resourceUrl : " + prompt.id);
    }
    if (input.prompts.defaultId !== undefined) {
      requireString(input.prompts.defaultId, "prompts.defaultId", { min: 1, max: 120 });
      if (!promptIds.has(input.prompts.defaultId)) throw new Error("prompts.defaultId ne référence aucun prompt.");
    }
  }

  for (const key of ["workflow", "collaboration"]) {
    if (input[key] !== undefined) {
      requireObject(input[key], key);
      rejectUnknownKeys(input[key], [], key);
    }
  }

  return deepFreeze(structuredClone(input));
}

function canonicalProductJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalProductJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalProductJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Produces the non-secret product context pinned by an experiment configuration.
 * Call with the validated, resource-resolved descriptor used to start the product.
 */
export async function createProductContext(configuration, { extensionVersions = {} } = {}) {
  const descriptor = validateProductConfiguration(configuration);
  if (!extensionVersions || typeof extensionVersions !== "object" || Array.isArray(extensionVersions)) {
    throw new TypeError("extensionVersions must be an object.");
  }
  for (const [extensionId, version] of Object.entries(extensionVersions)) {
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(extensionId) || typeof version !== "string" || !SEMVER.test(version)) {
      throw new TypeError("Invalid extension identifier or semantic version: " + extensionId);
    }
  }
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 is required to fingerprint a product descriptor.");
  const bytes = new TextEncoder().encode(canonicalProductJson(descriptor));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const fingerprint = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return {
    productId: descriptor.id,
    descriptorVersion: descriptor.version,
    descriptorSchemaVersion: descriptor.schemaVersion,
    descriptorFingerprint: "sha256:" + fingerprint,
    extensionVersions: structuredClone(extensionVersions)
  };
}

export function resolveProductResourceUrl(reference, descriptorUrl, { allowedOrigins = [] } = {}) {
  requireString(reference, "Référence de ressource", { min: 1, max: 2048 });
  const base = new URL(descriptorUrl);
  const target = new URL(reference, base);
  const localTarget = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
  if (!["https:", "http:"].includes(target.protocol) || (target.protocol !== "https:" && !localTarget) || target.username || target.password) {
    throw new Error("URL de ressource produit non autorisée.");
  }
  if (target.origin !== base.origin && !allowedOrigins.includes(target.origin)) {
    throw new Error("Origine de ressource produit non autorisée : " + target.origin);
  }
  return target;
}

function parseResponse(response, sourceUrl) {
  return response.text().then(text => {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("La configuration produit n'est pas un JSON valide : " + sourceUrl);
    }
    return validateProductConfiguration(value);
  });
}

async function loadProductPromptResources(configuration, descriptorUrl, { fetchImpl, cacheStorage, allowedOrigins }) {
  if (!configuration.prompts?.items?.length) return configuration;
  const items = [];
  for (const prompt of configuration.prompts.items) {
    if (prompt.content !== undefined || !prompt.resourceUrl) {
      items.push(prompt);
      continue;
    }
    const resourceUrl = resolveProductResourceUrl(prompt.resourceUrl, descriptorUrl, { allowedOrigins });
    let response;
    try {
      response = await fetchImpl(resourceUrl.href, { method: "GET", credentials: "omit", cache: "no-store" });
      if (!response.ok) response = null;
    } catch {
      response = null;
    }
    if (!response && cacheStorage?.open) {
      try {
        const cache = await cacheStorage.open(PRODUCT_CACHE_NAME);
        response = await cache.match(resourceUrl.href);
      } catch {
        response = null;
      }
    }
    if (!response) throw new Error("Ressource de prompt inaccessible et absente du cache : " + resourceUrl.href);
    const cachedResponse = response.clone?.();
    const text = await response.text();
    if (text.length > 50000) throw new Error("Le prompt dépasse la taille maximale autorisée : " + prompt.id);
    if (cachedResponse && cacheStorage?.open) {
      try {
        const cache = await cacheStorage.open(PRODUCT_CACHE_NAME);
        await cache.put(resourceUrl.href, cachedResponse);
      } catch {
        // Le cache des ressources reste une optimisation hors ligne.
      }
    }
    items.push({ ...prompt, content: text });
  }
  const resolved = structuredClone(configuration);
  resolved.prompts.items = items;
  return deepFreeze(resolved);
}

async function readCachedConfiguration(cacheStorage, url) {
  if (!cacheStorage?.open) return null;
  const cache = await cacheStorage.open(PRODUCT_CACHE_NAME);
  const response = await cache.match(url.href);
  if (!response) return null;
  return parseResponse(response, url.href);
}

export async function loadProductConfiguration(reference, {
  baseUrl = globalThis.location?.href || "http://localhost/",
  fetchImpl = globalThis.fetch,
  cacheStorage = globalThis.caches,
  allowedOrigins = []
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("Aucun fournisseur fetch disponible.");
  const url = new URL(reference, baseUrl);
  const base = new URL(baseUrl);
  const localDescriptor = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!["https:", "http:"].includes(url.protocol) || (url.protocol !== "https:" && !localDescriptor) || url.username || url.password) {
    throw new Error("URL de configuration produit non autorisée.");
  }
  if (url.origin !== base.origin && !allowedOrigins.includes(url.origin)) {
    throw new Error("Origine de configuration produit non autorisée : " + url.origin);
  }

  let response;
  try {
    response = await fetchImpl(url.href, { method: "GET", credentials: "omit", cache: "no-store" });
  } catch (error) {
    const cached = await readCachedConfiguration(cacheStorage, url);
    if (cached) return loadProductPromptResources(cached, url.href, { fetchImpl, cacheStorage, allowedOrigins });
    throw new Error("Configuration produit inaccessible et absente du cache : " + (error?.message || String(error)));
  }
  if (!response.ok) throw new Error("Chargement de la configuration produit impossible (" + response.status + ").");
  const cachedResponse = response.clone?.();
  const parsedConfiguration = await parseResponse(response, url.href);
  const configuration = await loadProductPromptResources(parsedConfiguration, url.href, { fetchImpl, cacheStorage, allowedOrigins });
  if (cachedResponse && cacheStorage?.open) {
    try {
      const cache = await cacheStorage.open(PRODUCT_CACHE_NAME);
      await cache.put(url.href, cachedResponse);
    } catch {
      // Le cache hors ligne améliore la disponibilité, mais ne bloque pas le démarrage.
    }
  }
  return configuration;
}
