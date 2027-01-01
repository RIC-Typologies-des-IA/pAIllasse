import { addConversation, getConversation, listConversations as listStoredConversations, putConversation, commitConversationMessage, listConversationMessages as listStoredMessages } from "../storage/indexeddb.js";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const PRODUCT_ID_PATTERN = /^[a-z0-9][a-z0-9.-]{0,127}$/;
const SCOPES = new Set(["personal", "project"]);
const VISIBILITIES = new Set(["private", "project"]);
const MESSAGE_ROLES = new Set(["user", "assistant", "tool"]);
const MESSAGE_STATUSES = new Set(["streaming", "complete", "error", "stopped"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const randomId = prefix => prefix + ":" + (globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2));

export const PRODUCT_PROMPT_OVERRIDE = "__product__";

function normalizePromptOverride(value) {
  if (value === null || value === undefined || value === PRODUCT_PROMPT_OVERRIDE) return value ?? null;
  if (typeof value !== "string" || !ID_PATTERN.test(value)) throw new TypeError("Surcharge de prompt de conversation invalide.");
  return value;
}

function normalizeInferenceOverride(value) {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || Object.keys(value).some(key => !["kind", "id", "model", "machineId", "engineId"].includes(key)) ||
      !["provider", "gateway"].includes(value.kind) ||
      typeof value.id !== "string" || !ID_PATTERN.test(value.id) ||
      typeof value.model !== "string" || !value.model.trim() || value.model.length > 512) {
    throw new TypeError("Surcharge de moteur de conversation invalide.");
  }
  if (value.machineId !== undefined && (typeof value.machineId !== "string" || !/^machine:[a-f0-9]{64}$/.test(value.machineId))) {
    throw new TypeError("Identifiant de machine du moteur invalide.");
  }
  if (value.engineId !== undefined && (typeof value.engineId !== "string" ||
      !value.machineId || value.engineId !== "engine:" + value.machineId + ":" + value.id)) {
    throw new TypeError("Identifiant de moteur non rattaché à sa machine.");
  }
  return {
    kind: value.kind, id: value.id, model: value.model.trim(),
    ...(value.machineId ? { machineId: value.machineId } : {}),
    ...(value.engineId ? { engineId: value.engineId } : {})
  };
}

export function createConversation({ id = randomId("conversation"), productId, scope, visibility, projectId = null, ownerId, title = "", createdAt = new Date().toISOString(), updatedAt = createdAt, inferenceOverride = null, promptOverride = null } = {}) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new TypeError("Identifiant de conversation invalide.");
  if (typeof productId !== "string" || !PRODUCT_ID_PATTERN.test(productId)) throw new TypeError("Identifiant produit invalide.");
  if (!SCOPES.has(scope)) throw new TypeError("La portée doit être personal ou project.");
  if (!VISIBILITIES.has(visibility)) throw new TypeError("La visibilité doit être private ou project.");
  if (typeof ownerId !== "string" || !ID_PATTERN.test(ownerId)) throw new TypeError("Identifiant du propriétaire invalide.");
  if (typeof title !== "string" || title.length > 120) throw new TypeError("Titre de conversation invalide.");
  if (!validDate(createdAt) || !validDate(updatedAt) || Date.parse(updatedAt) < Date.parse(createdAt)) throw new TypeError("Dates de conversation invalides.");
  if (scope === "personal" && (projectId !== null || visibility !== "private")) throw new TypeError("Une conversation personnelle est privée et sans projet.");
  if (scope === "project" && (typeof projectId !== "string" || !ID_PATTERN.test(projectId))) throw new TypeError("Une conversation de projet doit référencer un projet.");
  return { schemaVersion: 2, id, productId, scope, visibility, projectId, ownerId, title, createdAt, updatedAt, inferenceOverride: normalizeInferenceOverride(inferenceOverride), promptOverride: normalizePromptOverride(promptOverride) };
}

export function resolveConversationPolicy(environmentPolicy, projectOverride = null) {
  if (!isRecord(environmentPolicy) || !Array.isArray(environmentPolicy.allowedScopes) ||
      !isRecord(environmentPolicy.allowedVisibilities) || !environmentPolicy.taskId) {
    throw new TypeError("Politique de conversation d'environnement invalide.");
  }
  if (projectOverride === null || projectOverride === undefined) {
    return {
      taskId: environmentPolicy.taskId,
      allowedScopes: [...environmentPolicy.allowedScopes],
      allowedVisibilities: Object.fromEntries(environmentPolicy.allowedScopes.map(scope => [
        scope, [...(environmentPolicy.allowedVisibilities[scope] || [])]
      ]))
    };
  }
  if (!isRecord(projectOverride) ||
      Object.keys(projectOverride).some(key => !["allowedScopes", "allowedVisibilities"].includes(key))) {
    throw new TypeError("La surcharge projet ne peut modifier que les portées et visibilités.");
  }
  const scopes = projectOverride.allowedScopes ?? environmentPolicy.allowedScopes;
  if (!Array.isArray(scopes) || scopes.length === 0 || new Set(scopes).size !== scopes.length ||
      scopes.some(scope => !environmentPolicy.allowedScopes.includes(scope))) {
    throw new Error("Un projet ne peut pas élargir les portées autorisées par son environnement.");
  }
  const requestedVisibility = projectOverride.allowedVisibilities || {};
  if (!isRecord(requestedVisibility) || Object.keys(requestedVisibility).some(scope => !scopes.includes(scope))) {
    throw new Error("La surcharge projet définit une visibilité hors de ses portées autorisées.");
  }
  const allowedVisibilities = {};
  for (const scope of scopes) {
    const inherited = environmentPolicy.allowedVisibilities[scope];
    const requested = requestedVisibility[scope] ?? inherited;
    if (!Array.isArray(inherited) || !Array.isArray(requested) || requested.length === 0 ||
        new Set(requested).size !== requested.length || requested.some(value => !inherited.includes(value))) {
      throw new Error("Un projet ne peut pas élargir les visibilités autorisées par son environnement.");
    }
    allowedVisibilities[scope] = [...requested];
  }
  return { taskId: environmentPolicy.taskId, allowedScopes: [...scopes], allowedVisibilities };
}

export function assertConversationCreationAllowed(conversation, { policy, projectPermissions = [] } = {}) {
  if (!isRecord(policy) || !Array.isArray(policy.allowedScopes) || !policy.allowedScopes.includes(conversation.scope)) {
    throw new Error("Cette portée de conversation n'est pas autorisée par la politique du produit.");
  }
  const allowedVisibilities = policy.allowedVisibilities?.[conversation.scope];
  if (!Array.isArray(allowedVisibilities) || !allowedVisibilities.includes(conversation.visibility)) {
    throw new Error("Cette visibilité de conversation n'est pas autorisée par la politique du produit.");
  }
  if (conversation.scope === "project") {
    if (!projectPermissions.includes("read")) throw new Error("L'accès en lecture au projet est requis.");
    if (conversation.visibility === "project" && !projectPermissions.includes("write")) throw new Error("La permission write est requise pour créer une conversation partagée.");
  }
  return true;
}

export function canReadConversation(conversation, { actorId, projectPermissions = [] } = {}) {
  if (conversation.visibility === "private") return actorId === conversation.ownerId;
  return conversation.scope === "project" && projectPermissions.includes("read");
}

export function canWriteConversation(conversation, { actorId, projectPermissions = [] } = {}) {
  if (conversation.visibility === "private") return actorId === conversation.ownerId;
  return conversation.scope === "project" && projectPermissions.includes("write");
}

export function createConversationMessage({ id = randomId("message"), conversationId, role, content, createdAt = new Date().toISOString(), status = "complete", taskId = "conversation", model = null, route = null, traceId = null, toolCallId = null } = {}) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new TypeError("Identifiant de message invalide.");
  if (typeof conversationId !== "string" || !ID_PATTERN.test(conversationId)) throw new TypeError("Identifiant de conversation requis.");
  if (!MESSAGE_ROLES.has(role)) throw new TypeError("Rôle de message invalide.");
  if (typeof content !== "string") throw new TypeError("Le contenu du message doit être une chaîne.");
  if (!validDate(createdAt)) throw new TypeError("Date de message invalide.");
  if (!MESSAGE_STATUSES.has(status)) throw new TypeError("État de message invalide.");
  if (typeof taskId !== "string" || !ID_PATTERN.test(taskId)) throw new TypeError("Identifiant de tâche invalide.");
  for (const [label, value] of [["model", model], ["route", route], ["traceId", traceId], ["toolCallId", toolCallId]]) {
    if (value !== null && (typeof value !== "string" || value.length > 512)) throw new TypeError(label + " invalide.");
  }
  return { id, conversationId, role, content, createdAt, status, taskId, model, route, traceId, toolCallId };
}

export async function createConversationRecord(database, input, { actorId, policy, projectPermissions = [] } = {}) {
  if (typeof actorId !== "string" || !ID_PATTERN.test(actorId)) throw new TypeError("Identité locale requise.");
  if (input?.ownerId && input.ownerId !== actorId) throw new Error("Une conversation doit appartenir à l'acteur qui la crée.");
  const conversation = createConversation({ ...input, ownerId: actorId });
  assertConversationCreationAllowed(conversation, { policy, projectPermissions });
  await addConversation(database, conversation.productId, conversation);
  return conversation;
}

export async function listConversations(database, productId, { actorId, projectPermissionsById = {} } = {}) {
  const conversations = await listStoredConversations(database, productId);
  return conversations.filter(conversation => canReadConversation(conversation, {
    actorId, projectPermissions: projectPermissionsById[conversation.projectId] || []
  })).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function appendConversationMessage(database, productId, input, { actorId, projectPermissions = [] } = {}) {
  const conversation = await getConversation(database, productId, input?.conversationId);
  if (!conversation) throw new Error("Conversation introuvable.");
  if (!canWriteConversation(conversation, { actorId, projectPermissions })) throw new Error("Vous ne disposez pas du droit d'écriture sur cette conversation.");
  const message = createConversationMessage(input);
  const title = message.role === "user" && !conversation.title ? message.content.trim().replace(/\s+/g, " ").slice(0, 80) : conversation.title;
  const updatedAt = Date.parse(message.createdAt) > Date.parse(conversation.updatedAt) ? message.createdAt : conversation.updatedAt;
  const updatedConversation = { ...conversation, title, updatedAt };
  return commitConversationMessage(database, productId, updatedConversation, message);
}

export async function updateConversationPrompt(database, productId, conversationId, promptOverride, {
  actorId, projectPermissions = []
} = {}) {
  const conversation = await getConversation(database, productId, conversationId);
  if (!conversation) throw new Error("Conversation introuvable.");
  if (!canWriteConversation(conversation, { actorId, projectPermissions })) {
    throw new Error("Vous ne disposez pas du droit de modifier cette conversation.");
  }
  const updated = {
    ...conversation,
    schemaVersion: 2,
    promptOverride: normalizePromptOverride(promptOverride),
    updatedAt: new Date().toISOString()
  };
  await putConversation(database, productId, updated);
  return updated;
}

export async function updateConversationInference(database, productId, conversationId, inferenceOverride, {
  actorId, projectPermissions = []
} = {}) {
  const conversation = await getConversation(database, productId, conversationId);
  if (!conversation) throw new Error("Conversation introuvable.");
  if (!canWriteConversation(conversation, { actorId, projectPermissions })) {
    throw new Error("Vous ne disposez pas du droit de modifier cette conversation.");
  }
  const updated = {
    ...conversation,
    schemaVersion: 2,
    inferenceOverride: normalizeInferenceOverride(inferenceOverride),
    updatedAt: new Date().toISOString()
  };
  await putConversation(database, productId, updated);
  return updated;
}

export async function listConversationMessages(database, productId, conversationId, { actorId, projectPermissions = [] } = {}) {
  const conversation = await getConversation(database, productId, conversationId);
  if (!conversation) throw new Error("Conversation introuvable.");
  if (!canReadConversation(conversation, { actorId, projectPermissions })) throw new Error("Vous ne disposez pas du droit de lecture sur cette conversation.");
  const messages = await listStoredMessages(database, productId, conversationId);
  return messages.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}
