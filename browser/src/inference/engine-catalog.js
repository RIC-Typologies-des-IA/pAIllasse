import { inferenceEngineId } from "../identity/resource-ids.js";
import { INFERENCE_TASKS } from "./contracts.js";

const MACHINE_ID = /^machine:[a-f0-9]{64}$/;
const ENGINE_ID = /^engine:machine:[a-f0-9]{64}:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const STATUSES = new Set(["configured", "available", "offline", "suspended", "revoked"]);

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError(label + " invalide.");
  return value.trim();
}

export function normalizeEngineAdvertisement(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Annonce de moteur invalide.");
  const machineId = requireText(input.machineId, "machineId");
  if (!MACHINE_ID.test(machineId)) throw new TypeError("machineId doit être une identité machine SHA-256.");
  const localId = requireText(input.localId, "localId");
  const engineId = requireText(input.engineId, "engineId");
  if (!ENGINE_ID.test(engineId) || engineId !== inferenceEngineId(machineId, localId)) {
    throw new Error("engineId n'est pas rattaché à la machine annoncée.");
  }
  const provider = requireText(input.provider, "provider", 80);
  if (!PROVIDER_ID.test(provider)) throw new TypeError("Identifiant de fournisseur invalide.");
  const model = requireText(input.model, "model", 256);
  const status = input.status || "configured";
  if (!STATUSES.has(status)) throw new TypeError("État de moteur inconnu : " + status);
  const tasks = input.tasks ?? [];
  if (!Array.isArray(tasks) || tasks.length === 0 || tasks.some(task => !INFERENCE_TASKS.includes(task))) {
    throw new TypeError("Un moteur doit annoncer au moins une famille de tâches valide.");
  }
  const uniqueTasks = [...new Set(tasks)].sort();
  const revision = input.revision === undefined ? "1" : requireText(String(input.revision), "revision", 80);
  const observedAt = input.observedAt === undefined ? 0 : input.observedAt;
  if (!Number.isSafeInteger(observedAt) || observedAt < 0) throw new TypeError("observedAt invalide.");
  const peerId = input.peerId === undefined || input.peerId === null ? null : requireText(input.peerId, "peerId");
  const ownerIdentityId = input.ownerIdentityId === undefined || input.ownerIdentityId === null
    ? null : requireText(input.ownerIdentityId, "ownerIdentityId");
  return Object.freeze({
    engineId, machineId, localId, provider, model, tasks: Object.freeze(uniqueTasks),
    status, revision, observedAt, peerId, ownerIdentityId
  });
}

function immutableIdentity(engine) {
  return JSON.stringify([
    engine.engineId, engine.machineId, engine.localId, engine.provider, engine.model,
    engine.tasks, engine.revision, engine.ownerIdentityId
  ]);
}

export function mergeEngineCatalog(...catalogs) {
  const byId = new Map();
  for (const raw of catalogs.flat()) {
    const engine = normalizeEngineAdvertisement(raw);
    const previous = byId.get(engine.engineId);
    if (!previous) {
      byId.set(engine.engineId, engine);
      continue;
    }
    if (immutableIdentity(previous) !== immutableIdentity(engine)) {
      throw new Error("Deux annonces incompatibles revendiquent le même moteur : " + engine.engineId);
    }
    if (previous.observedAt === engine.observedAt && previous.status !== engine.status) {
      throw new Error("État concurrent ambigu pour le moteur : " + engine.engineId);
    }
    if (engine.observedAt > previous.observedAt) byId.set(engine.engineId, engine);
  }
  return Object.freeze([...byId.values()].sort((a, b) => a.engineId.localeCompare(b.engineId)));
}

export function localProfilesToEngineCatalog(profiles, machineId, { observedAt = Date.now() } = {}) {
  if (!Array.isArray(profiles)) throw new TypeError("La liste des profils doit être un tableau.");
  if (!MACHINE_ID.test(machineId)) throw new TypeError("Identité machine invalide.");
  return mergeEngineCatalog(profiles.map(profile => normalizeEngineAdvertisement({
    engineId: inferenceEngineId(machineId, profile.id),
    machineId, localId: profile.id, provider: profile.provider, model: profile.model,
    tasks: [profile.task || "llm"], status: "configured", revision: String(profile.version || "1"),
    observedAt, peerId: null, ownerIdentityId: profile.ownerIdentityId || null
  })));
}

export function listAvailableEngines(catalog, task = null) {
  const normalized = mergeEngineCatalog(catalog);
  if (task !== null && !INFERENCE_TASKS.includes(task)) throw new TypeError("Famille de tâche inconnue.");
  return normalized.filter(engine => engine.status === "available" && (!task || engine.tasks.includes(task)));
}
