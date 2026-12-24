import { chatCompletionsEndpoint } from "../inference.js";

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/;
const PROTOCOLS = new Set(["openai-compatible", "anthropic", "lemonade-systemone"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;
const clone = value => JSON.parse(JSON.stringify(value ?? null));

export function createInferenceConfiguration(value = {}) {
  const source = isRecord(value) ? value : {};
  return {
    schemaVersion: 1,
    providers: Array.isArray(source.providers) ? clone(source.providers) : [],
    gateways: Array.isArray(source.gateways) ? clone(source.gateways) : [],
    routes: isRecord(source.routes) ? clone(source.routes) : {}
  };
}

function validateProvider(provider, taskIds, errors) {
  if (!isRecord(provider) || !ID_PATTERN.test(provider.id || "") || !nonEmpty(provider.name) ||
      !PROTOCOLS.has(provider.protocol) || !nonEmpty(provider.baseUrl)) {
    errors.push("Chaque fournisseur doit définir id, name, protocol et baseUrl.");
    return;
  }
  if (Object.keys(provider).some(key => !["id", "name", "protocol", "baseUrl", "enabledTasks", "models", "credentialId"].includes(key))) {
    errors.push(`Le fournisseur ${provider.id} contient un champ non pris en charge ; les secrets ne doivent pas être dans cette configuration.`);
  }
  try { chatCompletionsEndpoint(provider.baseUrl); }
  catch (error) { errors.push(`Adresse invalide pour le fournisseur ${provider.id} : ${error.message}`); }
  if (provider.protocol === "lemonade-systemone") {
    try {
      const url = new URL(provider.baseUrl);
      const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);
      if (url.protocol !== "http:" || !loopback || url.username || url.password || url.search || url.hash) {
        errors.push("Le protocole Lemonade SystemOne exige une URL HTTP locale sans identifiants, paramètres ni fragment.");
      }
    } catch {
      errors.push("URL locale invalide pour Lemonade SystemOne.");
    }
  }
  if (!Array.isArray(provider.enabledTasks) || new Set(provider.enabledTasks).size !== provider.enabledTasks.length) {
    errors.push(`Les tâches activées du fournisseur ${provider.id} doivent être une liste sans doublons.`);
  } else for (const taskId of provider.enabledTasks) {
    if (!taskIds.has(taskId)) errors.push(`Tâche inconnue ${taskId} pour le fournisseur ${provider.id}.`);
  }
  if (!isRecord(provider.models)) errors.push(`Les modèles du fournisseur ${provider.id} doivent être un objet.`);
  else for (const [taskId, model] of Object.entries(provider.models)) {
    if (!taskIds.has(taskId) || !nonEmpty(model)) errors.push(`Modèle invalide pour la tâche ${taskId} du fournisseur ${provider.id}.`);
  }
  if (provider.credentialId !== undefined && !ID_PATTERN.test(provider.credentialId)) {
    errors.push(`Identifiant de credential invalide pour le fournisseur ${provider.id}.`);
  }
}

function validateGateway(gateway, taskIds, errors) {
  if (!isRecord(gateway) || !ID_PATTERN.test(gateway.id || "") || !nonEmpty(gateway.name) || !nonEmpty(gateway.url)) {
    errors.push("Chaque Gateway doit définir id, name et url.");
    return;
  }
  if (Object.keys(gateway).some(key => !["id", "name", "url", "enabledTasks", "models"].includes(key))) {
    errors.push(`La Gateway ${gateway.id} contient un champ non pris en charge.`);
  }
  let parsed;
  try { parsed = new URL(gateway.url); }
  catch { errors.push(`URL invalide pour la Gateway ${gateway.id}.`); return; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    errors.push(`La Gateway ${gateway.id} doit utiliser HTTPS sans identifiants, paramètres ni fragments dans l'URL.`);
  }
  if (!Array.isArray(gateway.enabledTasks) || new Set(gateway.enabledTasks).size !== gateway.enabledTasks.length) {
    errors.push(`Les tâches activées de la Gateway ${gateway.id} doivent être une liste sans doublons.`);
  } else for (const taskId of gateway.enabledTasks) {
    if (!taskIds.has(taskId)) errors.push(`Tâche inconnue ${taskId} pour la Gateway ${gateway.id}.`);
  }
  if (!isRecord(gateway.models)) errors.push(`Les modèles de la Gateway ${gateway.id} doivent être un objet.`);
  else for (const [taskId, model] of Object.entries(gateway.models)) {
    if (!taskIds.has(taskId) || !nonEmpty(model)) errors.push(`Modèle invalide pour la tâche ${taskId} de la Gateway ${gateway.id}.`);
  }
}

export function validateInferenceConfiguration(config, tasks = []) {
  const errors = [];
  if (!isRecord(config) || config.schemaVersion !== 1) {
    return { valid: false, errors: ["La configuration d'inférence doit utiliser schemaVersion 1."] };
  }
  if (Object.keys(config).some(key => !["schemaVersion", "providers", "gateways", "routes"].includes(key))) {
    errors.push("La configuration d'inférence contient un champ non pris en charge.");
  }
  const taskList = Array.isArray(tasks) ? tasks : [];
  const taskIds = new Set(taskList.map(task => task?.id).filter(nonEmpty));
  if (!Array.isArray(config.providers) || !Array.isArray(config.gateways) || !isRecord(config.routes)) {
    errors.push("providers, gateways et routes doivent être respectivement des tableaux, un tableau et un objet.");
    return { valid: false, errors };
  }
  if (new Set(config.providers.map(provider => provider?.id)).size !== config.providers.length) errors.push("Les identifiants de fournisseurs doivent être uniques.");
  if (new Set(config.gateways.map(gateway => gateway?.id)).size !== config.gateways.length) errors.push("Les identifiants de Gateways doivent être uniques.");
  for (const provider of config.providers) validateProvider(provider, taskIds, errors);
  for (const gateway of config.gateways) validateGateway(gateway, taskIds, errors);

  for (const [taskId, route] of Object.entries(config.routes)) {
    if (!taskIds.has(taskId)) { errors.push(`Route définie pour une tâche inconnue : ${taskId}.`); continue; }
    if (!isRecord(route)) { errors.push(`Route invalide pour la tâche ${taskId}.`); continue; }
    if (route.kind === "provider") {
      const provider = config.providers.find(item => item?.id === route.providerId);
      if (!provider) errors.push(`Fournisseur absent pour la tâche ${taskId}.`);
      else {
        if (!Array.isArray(provider.enabledTasks) || !provider.enabledTasks.includes(taskId)) errors.push(`Le fournisseur ${provider.id} n'est pas activé pour la tâche ${taskId}.`);
        if (!isRecord(provider.models) || !nonEmpty(provider.models[taskId])) errors.push(`Aucun modèle n'est défini pour la tâche ${taskId} sur ${provider.id}.`);
      }
    } else if (route.kind === "gateway") {
      const gateway = config.gateways.find(item => item?.id === route.gatewayId);
      if (!gateway) errors.push(`Gateway absente pour la tâche ${taskId}.`);
      else {
        if (!Array.isArray(gateway.enabledTasks) || !gateway.enabledTasks.includes(taskId)) errors.push(`La Gateway ${gateway.id} n'est pas activée pour la tâche ${taskId}.`);
        if (!isRecord(gateway.models) || !nonEmpty(gateway.models[taskId])) errors.push(`Aucun modèle n'est défini pour la tâche ${taskId} sur la Gateway ${gateway.id}.`);
      }
    } else errors.push(`Type de route inconnu pour la tâche ${taskId}.`);
    const allowedRouteKeys = route.kind === "provider" ? ["kind", "providerId"] :
      route.kind === "gateway" ? ["kind", "gatewayId"] : ["kind"];
    if (Object.keys(route).some(key => !allowedRouteKeys.includes(key))) {
      errors.push(`La route de la tâche ${taskId} contient un champ non pris en charge.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function resolveConfiguredInferenceTask({
  config,
  tasks = [],
  taskId,
  credentials = {}
} = {}) {
  const validation = validateInferenceConfiguration(config, tasks);
  if (!validation.valid) throw new Error("Configuration d'inférence invalide : " + validation.errors.join(" "));
  const route = config.routes[taskId];
  if (!route) throw new Error("Aucune route configurée pour la tâche " + taskId + ".");
  if (route.kind === "provider") {
    const provider = config.providers.find(item => item.id === route.providerId);
    return {
      baseUrl: provider.baseUrl,
      model: provider.models[taskId],
      apiKey: credentials[provider.credentialId || provider.id] || "",
      credentials: "omit",
      route: "local",
      providerId: provider.id,
      protocol: provider.protocol
    };
  }
  const gateway = config.gateways.find(item => item.id === route.gatewayId);
  return {
    baseUrl: gateway.url,
    model: gateway.models[taskId],
    apiKey: "",
    credentials: "include",
    route: "gateway",
    gatewayId: gateway.id
  };
}

export function assignTaskRoute(config, taskId, route, tasks = []) {
  const next = createInferenceConfiguration(config);
  next.routes[taskId] = clone(route);
  const validation = validateInferenceConfiguration(next, tasks);
  if (!validation.valid) throw new Error("Route refusée : " + validation.errors.join(" "));
  return next;
}
