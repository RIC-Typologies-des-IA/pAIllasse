import { INFERENCE_TASKS, normalizeInferenceTask } from "./contracts.js";
import { machineResourceId } from "../identity/resource-ids.js";

function normalizeCapabilities(value) {
  const source = Array.isArray(value) ? value : [];
  return [...new Set(source.map(normalizeInferenceTask))];
}

function validateEndpoint(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " est requis.");
  let url;
  try { url = new URL(value); } catch { throw new TypeError(label + " est invalide."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error(label + " doit utiliser HTTPS hors boucle locale.");
  }
  if (url.username || url.password || url.search || url.hash) throw new Error(label + " ne doit pas contenir d'identifiants, de paramètres secrets ou de fragment.");
  return url.origin + url.pathname.replace(/\/$/, "");
}

function validateGatewayEndpoint(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " est requis.");
  let url;
  try { url = new URL(value); } catch { throw new TypeError(label + " est invalide."); }
  const loopback = ["127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error(label + " doit utiliser HTTPS hors loopback littéral.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(label + " ne doit pas contenir d'identifiants, de paramètres secrets ou de fragment.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

export function acknowledgeDirectCredentialExposure(routing, task) {
  const normalizedTask = normalizeInferenceTask(task);
  const config = normalizeInferenceRouting(routing);
  if (config.routes[normalizedTask].mode !== "direct") {
    throw new Error("La confirmation d'exposition ne concerne qu'une route directe.");
  }
  return {
    ...config,
    routes: {
      ...config.routes,
      [normalizedTask]: {
        ...config.routes[normalizedTask],
        allowBrowserCredentialExposure: true
      }
    }
  };
}

export function revokeDirectCredentialExposure(routing, task) {
  const normalizedTask = normalizeInferenceTask(task);
  const config = normalizeInferenceRouting(routing);
  return {
    ...config,
    routes: {
      ...config.routes,
      [normalizedTask]: {
        ...config.routes[normalizedTask],
        allowBrowserCredentialExposure: false
      }
    }
  };
}

export function createDefaultInferenceRouting() {
  return {
    schemaVersion: 1,
    routes: Object.fromEntries(INFERENCE_TASKS.map(task => [task, { mode: "direct", profileId: null, allowBrowserCredentialExposure: false }])),
    gateways: []
  };
}

export function normalizeInferenceRouting(value, { machineId = null } = {}) {
  const defaults = createDefaultInferenceRouting();
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const sourceGateways = Array.isArray(value.gateways) ? value.gateways : [];
  if (sourceGateways.length > 256) throw new RangeError("Le nombre de gateways configurées dépasse la limite de sécurité.");
  const seenGatewayIds = new Set();
  const gateways = sourceGateways.map((gateway, index) => {
    const id = String(gateway?.id ?? index + 1);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(id) || seenGatewayIds.has(id)) {
      throw new TypeError("Identifiant de gateway invalide ou dupliqué.");
    }
    seenGatewayIds.add(id);
    const ownerMachineId = gateway?.machineId || machineId;
    return {
      id,
      name: String(gateway?.name || "Gateway " + (index + 1)).slice(0, 80),
      baseUrl: String(gateway?.baseUrl || gateway?.url || ""),
      capabilities: normalizeCapabilities(gateway?.capabilities),
      ...(ownerMachineId ? {
        machineId: ownerMachineId,
        resourceId: machineResourceId(ownerMachineId, "gateway", id)
      } : {})
    };
  });
  const routes = { ...defaults.routes };
  for (const task of INFERENCE_TASKS) {
    let raw = value.routes?.[task];
    if (task === "transcription" && raw === undefined) raw = value.routes?.audio;
    if (raw === "direct") routes[task] = { mode: "direct", profileId: null, allowBrowserCredentialExposure: false };
    else if (typeof raw === "string" && /^gateway-[A-Za-z0-9_-]+$/.test(raw)) {
      routes[task] = { mode: "gateway", gatewayId: raw.slice("gateway-".length) };
    } else if (raw && typeof raw === "object" && raw.mode === "gateway") {
      routes[task] = { mode: "gateway", gatewayId: String(raw.gatewayId || "") };
    } else if (raw && typeof raw === "object" && raw.mode === "direct") {
      routes[task] = { mode: "direct", profileId: raw.profileId ? String(raw.profileId) : null, allowBrowserCredentialExposure: raw.allowBrowserCredentialExposure === true };
    }
  }
  return { schemaVersion: 1, routes, gateways };
}

export function resolveInferenceRoute({ task, routing, profiles = [], machineId = null } = {}) {
  const normalizedTask = normalizeInferenceTask(task);
  const config = normalizeInferenceRouting(routing, { machineId });
  const route = config.routes[normalizedTask];
  if (route.mode === "direct") {
    const profile = (profiles || []).find(item => item.task === normalizedTask && (!route.profileId || item.id === route.profileId));
    if (!profile) throw new Error("Aucun profil direct configuré pour la tâche " + normalizedTask + ".");
    return Object.freeze({
      task: normalizedTask,
      mode: "direct",
      profileId: profile.id,
      provider: profile.provider,
      baseUrl: validateEndpoint(profile.baseUrl, "Endpoint du profil " + profile.id),
      model: profile.model || "",
      credentialRef: profile.credentialRef || null,
      credentials: "omit",
      security: Object.freeze({
        credentialExposure: profile.credentialRef ? "browser" : "none",
        requiresAcknowledgement: Boolean(profile.credentialRef) && route.allowBrowserCredentialExposure !== true && profile.browserCredentialExposureAcknowledged !== true,
        acknowledged: Boolean(profile.credentialRef) && (route.allowBrowserCredentialExposure === true || profile.browserCredentialExposureAcknowledged === true),
        warning: profile.credentialRef
          ? "Cette route directe utilise un credential accessible au contexte navigateur. Préférez une gateway personnelle pour garder la clé côté serveur."
          : null
      })
    });
  }

  const gateway = config.gateways.find(item => item.id === route.gatewayId);
  if (!gateway) throw new Error("Gateway introuvable pour la tâche " + normalizedTask + ".");
  if (!gateway.capabilities.includes(normalizedTask)) {
    throw new Error("La Gateway " + gateway.name + " ne déclare pas la capacité " + normalizedTask + ".");
  }
  return Object.freeze({
    task: normalizedTask,
    mode: "gateway",
    gatewayId: gateway.id,
    ...(gateway.machineId ? { machineId: gateway.machineId, resourceId: gateway.resourceId } : {}),
    baseUrl: validateGatewayEndpoint(gateway.baseUrl, "URL de la Gateway " + gateway.name),
    credentials: "omit",
    security: Object.freeze({
      credentialExposure: "gateway",
      requiresAcknowledgement: false,
      acknowledged: true,
      warning: null
    })
  });
}
