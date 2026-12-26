/**
 * Executable transition model for pAIllasse experiments.
 *
 * Pure domain layer: no IndexedDB, UI, provider SDK, or product-specific rules.
 * Logical identities are mutable only through head pointers; revisions and runs
 * are immutable records. Every command is atomic from the caller's perspective.
 */

const clone = value => structuredClone(value ?? null);
const collections = ["experiences", "experienceRevisions", "configurations", "configurationRevisions", "datasets", "datasetRevisions", "protocols", "protocolRevisions", "workSessions", "runs", "evaluations", "provenance", "idempotency"];

export function createFormalExperimentState(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const state = { schemaVersion: 1 };
  for (const key of collections) state[key] = Array.isArray(source[key]) ? clone(source[key]) : [];
  return state;
}

function assertNoSecretMaterial(value, path = "$") {
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value)) {
    if (/^(api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization|private[_-]?key|credentials?)$/i.test(key)) {
      throw new Error("Secret material must not be stored in experiment records (" + path + "." + key + "). Store a non-sensitive credential reference instead.");
    }
    assertNoSecretMaterial(nested, path + "." + key);
  }
}

function requireId(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " must be a non-empty string.");
}

function uniqueById(items, label) {
  const seen = new Set();
  for (const item of items) {
    requireId(item.id, label + ".id");
    if (seen.has(item.id)) throw new Error("Duplicate " + label + " id: " + item.id);
    seen.add(item.id);
  }
  return seen;
}

function find(items, id, label) {
  const value = items.find(item => item.id === id);
  if (!value) throw new Error(label + " not found: " + id);
  return value;
}

function appendUnique(items, item, label) {
  requireId(item.id, label + ".id");
  if (items.some(existing => existing.id === item.id)) throw new Error("Duplicate " + label + " id: " + item.id);
  items.push(item);
}

function revisionFor(state, collection, revisionId, ownerId, ownerField, label) {
  const revision = find(state[collection], revisionId, label + " revision");
  if (revision[ownerField] !== ownerId) throw new Error(label + " revision belongs to another identity.");
  return revision;
}

function addProvenance(state, { id, activity, used = [], generated = [], agentId = null, at }) {
  appendUnique(state.provenance, { id, activity, used: [...used], generated: [...generated], agentId, at }, "provenance");
}

export function validateFormalExperimentState(value) {
  const state = createFormalExperimentState(value);
  assertNoSecretMaterial(state);
  for (const key of collections) uniqueById(state[key], key);
  const experiences = uniqueById(state.experiences, "experience");
  const experienceRevisions = uniqueById(state.experienceRevisions, "experience revision");
  const workSessions = uniqueById(state.workSessions, "work session");
  const configurations = uniqueById(state.configurations, "configuration");
  const configurationRevisions = uniqueById(state.configurationRevisions, "configuration revision");
  const datasets = uniqueById(state.datasets, "dataset");
  const datasetRevisions = uniqueById(state.datasetRevisions, "dataset revision");
  const protocols = uniqueById(state.protocols, "protocol");
  const protocolRevisions = uniqueById(state.protocolRevisions, "protocol revision");
  const runs = uniqueById(state.runs, "run");

  for (const experience of state.experiences) {
    if (experience.headRevisionId) revisionFor(state, "experienceRevisions", experience.headRevisionId, experience.id, "experienceId", "Experience");
  }
  for (const revision of state.experienceRevisions) {
    if (!experiences.has(revision.experienceId)) throw new Error("Orphan experience revision.");
    if (revision.parentRevisionId) revisionFor(state, "experienceRevisions", revision.parentRevisionId, revision.experienceId, "experienceId", "Parent experience");
    if (!revision.contentFingerprint) throw new Error("Experience revision requires a content fingerprint.");
  }
  for (const session of state.workSessions) {
    if (!experiences.has(session.experienceId)) throw new Error("Work session references an unknown experience.");
    if (!["active", "closed"].includes(session.status)) throw new Error("Invalid work session status.");
    if (session.configurationRevisionId) {
      const configRevision = find(state.configurationRevisions, session.configurationRevisionId, "Configuration revision");
      if (find(state.configurations, configRevision.configurationId, "Configuration").experienceId !== session.experienceId) {
        throw new Error("Work session configuration belongs to another experience.");
      }
    }
  }
  for (const config of state.configurations) {
    if (!experiences.has(config.experienceId)) throw new Error("Configuration references an unknown experience.");
    if (config.headRevisionId) revisionFor(state, "configurationRevisions", config.headRevisionId, config.id, "configurationId", "Configuration");
  }
  for (const revision of state.configurationRevisions) {
    if (!configurations.has(revision.configurationId)) throw new Error("Orphan configuration revision.");
    if (revision.parentRevisionId) revisionFor(state, "configurationRevisions", revision.parentRevisionId, revision.configurationId, "configurationId", "Parent configuration");
    if (!revision.contentFingerprint) throw new Error("Configuration revision requires a content fingerprint.");
  }
  for (const dataset of state.datasets) {
    if (dataset.headRevisionId) revisionFor(state, "datasetRevisions", dataset.headRevisionId, dataset.id, "datasetId", "Dataset");
  }
  for (const revision of state.datasetRevisions) {
    if (!datasets.has(revision.datasetId)) throw new Error("Orphan dataset revision.");
    if (!revision.contentFingerprint) throw new Error("Dataset revision requires a content fingerprint.");
    if (revision.sourceWorkSessionId) { const session = find(state.workSessions, revision.sourceWorkSessionId, "Source work session"); if (session.status !== "closed") throw new Error("A dataset can only be frozen from a closed work session."); }
    if (revision.parentRevisionId) revisionFor(state, "datasetRevisions", revision.parentRevisionId, revision.datasetId, "datasetId", "Parent dataset");
    for (const sourceId of revision.derivedFromRevisionIds || []) {
      if (!datasetRevisions.has(sourceId)) throw new Error("Dataset derivation references an unknown revision.");
    }
  }
  assertAcyclicDatasetDerivations(state.datasetRevisions);
  assertAcyclicRevisionParents(state.experienceRevisions, "Experience");
  assertAcyclicRevisionParents(state.configurationRevisions, "Configuration");
  assertAcyclicRevisionParents(state.protocolRevisions, "Protocol");
  for (const protocol of state.protocols) {
    if (!experiences.has(protocol.experienceId)) throw new Error("Protocol references an unknown experience.");
    if (protocol.headRevisionId) revisionFor(state, "protocolRevisions", protocol.headRevisionId, protocol.id, "protocolId", "Protocol");
  }
  for (const revision of state.protocolRevisions) {
    if (!protocols.has(revision.protocolId)) throw new Error("Orphan protocol revision.");
    if (revision.parentRevisionId) revisionFor(state, "protocolRevisions", revision.parentRevisionId, revision.protocolId, "protocolId", "Parent protocol");
    if (!revision.contentFingerprint) throw new Error("Protocol revision requires a content fingerprint.");
    const protocolOwner = find(state.protocols, revision.protocolId, "Protocol");
    const experienceRevision = find(state.experienceRevisions, revision.experienceRevisionId, "Experience revision");
    if (experienceRevision.experienceId !== protocolOwner.experienceId) throw new Error("Protocol experience revision belongs to another experience.");
    const datasetRevision = find(state.datasetRevisions, revision.datasetRevisionId, "Dataset revision");
    find(state.datasets, datasetRevision.datasetId, "Dataset");
    for (const id of revision.configurationRevisionIds || []) {
      const configRevision = find(state.configurationRevisions, id, "Configuration revision");
      const configuration = find(state.configurations, configRevision.configurationId, "Configuration");
      if (configuration.experienceId !== find(state.protocols, revision.protocolId, "Protocol").experienceId) {
        throw new Error("Protocol and configuration must belong to the same experience.");
      }
    }
  }
  for (const run of state.runs) {
    const protocolRevision = find(state.protocolRevisions, run.protocolRevisionId, "Protocol revision");
    if (!state.protocols.some(protocol => protocol.id === protocolRevision.protocolId)) throw new Error("Run references invalid protocol.");
    const configRevision = find(state.configurationRevisions, run.configurationRevisionId, "Configuration revision");
    if (!protocolRevision.configurationRevisionIds.includes(configRevision.id)) throw new Error("Run configuration is not declared by its protocol.");
    if (run.datasetRevisionId !== protocolRevision.datasetRevisionId) throw new Error("Run dataset differs from its protocol snapshot.");
    if (!["planned", "running", "completed", "failed", "cancelled"].includes(run.status)) throw new Error("Invalid run status.");
    if (run.replayOfRunId) find(state.runs, run.replayOfRunId, "Source run");
  }
  for (const evaluation of state.evaluations) find(state.runs, evaluation.runId, "Evaluated run");
  return true;
}

function assertAcyclicRevisionParents(revisions, label) {
  const byId = new Map(revisions.map(item => [item.id, item]));
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error(label + " revision cycle detected.");
    if (visited.has(id)) return;
    visiting.add(id);
    const parent = byId.get(id)?.parentRevisionId;
    if (parent) visit(parent);
    visiting.delete(id);
    visited.add(id);
  }
  for (const revision of revisions) visit(revision.id);
}

function assertAcyclicDatasetDerivations(revisions) {
  const byId = new Map(revisions.map(item => [item.id, item]));
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error("Dataset derivation cycle detected.");
    if (visited.has(id)) return;
    visiting.add(id);
    const revision = byId.get(id);
    for (const parent of [...(revision?.derivedFromRevisionIds || []), ...(revision?.parentRevisionId ? [revision.parentRevisionId] : [])]) visit(parent);
    visiting.delete(id);
    visited.add(id);
  }
  for (const revision of revisions) visit(revision.id);
}

function canonicalSerialize(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalSerialize).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalSerialize(value[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function hashContent(value) {
  // Non-cryptographic fingerprint only. Artifact integrity must use SHA-256 at the boundary.
  const text = canonicalSerialize(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return "fnv1a32:" + (hash >>> 0).toString(16).padStart(8, "0");
}

function execute(state, command) {
  const now = command.at || new Date().toISOString();
  const agentId = command.agentId || null;
  switch (command.type) {
    case "CREATE_EXPERIENCE": {
      const item = { id: command.experienceId, title: command.title || "", headRevisionId: null, createdAt: now };
      appendUnique(state.experiences, item, "experience");
      const revision = { id: command.revisionId || command.experienceId + "-r1", experienceId: item.id, content: clone(command.content || { title: item.title }), contentFingerprint: hashContent(command.content || { title: item.title }), createdAt: now, createdBy: agentId };
      appendUnique(state.experienceRevisions, revision, "experience revision");
      item.headRevisionId = revision.id;
      addProvenance(state, { id: command.provenanceId || revision.id + ":created", activity: "create-experience", generated: [item.id, revision.id], agentId, at: now });
      return item;
    }
    case "REVISE_EXPERIENCE": {
      const experience = find(state.experiences, command.experienceId, "Experience");
      const revision = { id: command.revisionId, experienceId: experience.id, parentRevisionId: command.parentRevisionId ?? experience.headRevisionId, content: clone(command.content), contentFingerprint: hashContent(command.content), createdAt: now, createdBy: agentId };
      if (revision.parentRevisionId) revisionFor(state, "experienceRevisions", revision.parentRevisionId, experience.id, "experienceId", "Parent experience");
      appendUnique(state.experienceRevisions, revision, "experience revision");
      experience.headRevisionId = revision.id;
      addProvenance(state, { id: command.provenanceId || revision.id + ":created", activity: "revise-experience", used: revision.parentRevisionId ? [revision.parentRevisionId] : [], generated: [revision.id], agentId, at: now });
      return revision;
    }
    case "CREATE_CONFIGURATION": {
      find(state.experiences, command.experienceId, "Experience");
      const config = { id: command.configurationId, experienceId: command.experienceId, name: command.name || "", headRevisionId: null, createdAt: now };
      appendUnique(state.configurations, config, "configuration");
      return execute(state, { ...command, type: "REVISE_CONFIGURATION", revisionId: command.revisionId, content: command.content, at: now, agentId });
    }
    case "REVISE_CONFIGURATION": {
      const config = find(state.configurations, command.configurationId, "Configuration");
      const revision = { id: command.revisionId, configurationId: config.id, parentRevisionId: command.parentRevisionId ?? config.headRevisionId, content: clone(command.content), contentFingerprint: hashContent(command.content), createdAt: now, createdBy: agentId };
      if (revision.parentRevisionId) revisionFor(state, "configurationRevisions", revision.parentRevisionId, config.id, "configurationId", "Parent configuration");
      appendUnique(state.configurationRevisions, revision, "configuration revision");
      config.headRevisionId = revision.id;
      addProvenance(state, { id: command.provenanceId || revision.id + ":created", activity: "revise-configuration", used: revision.parentRevisionId ? [revision.parentRevisionId] : [], generated: [revision.id], agentId, at: now });
      return revision;
    }
    case "CREATE_DATASET": {
      const dataset = { id: command.datasetId, name: command.name || "", headRevisionId: null, createdAt: now };
      appendUnique(state.datasets, dataset, "dataset");
      return execute(state, { ...command, type: "REVISE_DATASET", revisionId: command.revisionId, items: command.items || [], at: now, agentId });
    }
    case "REVISE_DATASET": {
      const dataset = find(state.datasets, command.datasetId, "Dataset");
      const parents = [...(command.derivedFromRevisionIds || [])];
      for (const id of parents) find(state.datasetRevisions, id, "Source dataset revision");
      const sourceWorkSessionId = command.sourceWorkSessionId || null;
      if (sourceWorkSessionId && find(state.workSessions, sourceWorkSessionId, "Source work session").status !== "closed") throw new Error("Close the work session before freezing it as a dataset.");
      const revision = { id: command.revisionId, datasetId: dataset.id, parentRevisionId: command.parentRevisionId ?? dataset.headRevisionId, derivedFromRevisionIds: parents, sourceWorkSessionId, items: clone(command.items ?? []), contentFingerprint: hashContent(command.items ?? []), createdAt: now, createdBy: agentId };
      if (revision.parentRevisionId) revisionFor(state, "datasetRevisions", revision.parentRevisionId, dataset.id, "datasetId", "Parent dataset");
      appendUnique(state.datasetRevisions, revision, "dataset revision");
      dataset.headRevisionId = revision.id;
      addProvenance(state, { id: command.provenanceId || revision.id + ":created", activity: "revise-dataset", used: [...parents, ...(revision.parentRevisionId ? [revision.parentRevisionId] : []), ...(sourceWorkSessionId ? [sourceWorkSessionId] : [])], generated: [revision.id], agentId, at: now });
      return revision;
    }
    case "CREATE_PROTOCOL": {
      find(state.experiences, command.experienceId, "Experience");
      const protocol = { id: command.protocolId, experienceId: command.experienceId, name: command.name || "", headRevisionId: null, createdAt: now };
      appendUnique(state.protocols, protocol, "protocol");
      return execute(state, { ...command, type: "REVISE_PROTOCOL", revisionId: command.revisionId, experienceRevisionId: command.experienceRevisionId || find(state.experiences, command.experienceId, "Experience").headRevisionId, at: now, agentId });
    }
    case "REVISE_PROTOCOL": {
      const protocol = find(state.protocols, command.protocolId, "Protocol");
      find(state.datasetRevisions, command.datasetRevisionId, "Dataset revision");
      const configurationRevisionIds = [...new Set(command.configurationRevisionIds || [])];
      if (!configurationRevisionIds.length) throw new Error("A protocol must reference at least one configuration revision.");
      for (const id of configurationRevisionIds) find(state.configurationRevisions, id, "Configuration revision");
      const experienceRevisionId = command.experienceRevisionId || find(state.experiences, protocol.experienceId, "Experience").headRevisionId;
      if (find(state.experienceRevisions, experienceRevisionId, "Experience revision").experienceId !== protocol.experienceId) throw new Error("Protocol experience revision belongs to another experience.");
      const revision = { id: command.revisionId, protocolId: protocol.id, experienceRevisionId, parentRevisionId: command.parentRevisionId ?? protocol.headRevisionId, configurationRevisionIds, datasetRevisionId: command.datasetRevisionId, conditions: clone(command.conditions || {}), contentFingerprint: hashContent({ experienceRevisionId, configurationRevisionIds, datasetRevisionId: command.datasetRevisionId, conditions: command.conditions || {} }), createdAt: now, createdBy: agentId };
      if (revision.parentRevisionId) revisionFor(state, "protocolRevisions", revision.parentRevisionId, protocol.id, "protocolId", "Parent protocol");
      appendUnique(state.protocolRevisions, revision, "protocol revision");
      protocol.headRevisionId = revision.id;
      addProvenance(state, { id: command.provenanceId || revision.id + ":created", activity: "revise-protocol", used: [revision.experienceRevisionId, ...configurationRevisionIds, revision.datasetRevisionId], generated: [revision.id], agentId, at: now });
      return revision;
    }
    case "CREATE_WORK_SESSION": {
      const experience = find(state.experiences, command.experienceId, "Experience");
      const session = { id: command.workSessionId, experienceId: experience.id, configurationRevisionId: command.configurationRevisionId || null, status: "active", startedAt: now, endedAt: null, metadata: clone(command.metadata || {}) };
      if (session.configurationRevisionId) {
        const revision = find(state.configurationRevisions, session.configurationRevisionId, "Configuration revision");
        if (find(state.configurations, revision.configurationId, "Configuration").experienceId !== experience.id) throw new Error("Work session configuration belongs to another experience.");
      }
      appendUnique(state.workSessions, session, "work session");
      addProvenance(state, { id: command.provenanceId || session.id + ":created", activity: "create-work-session", used: session.configurationRevisionId ? [session.configurationRevisionId] : [experience.headRevisionId], generated: [session.id], agentId, at: now });
      return session;
    }
    case "CLOSE_WORK_SESSION": {
      const session = find(state.workSessions, command.workSessionId, "Work session");
      if (session.status !== "active") throw new Error("Only an active work session can be closed.");
      session.status = "closed"; session.endedAt = now;
      addProvenance(state, { id: command.provenanceId || session.id + ":closed", activity: "close-work-session", used: [session.id], generated: [], agentId, at: now });
      return session;
    }
    case "PLAN_RUN": {
      const protocol = find(state.protocolRevisions, command.protocolRevisionId, "Protocol revision");
      const configurationRevisionId = command.configurationRevisionId || protocol.configurationRevisionIds[0];
      if (!protocol.configurationRevisionIds.includes(configurationRevisionId)) throw new Error("Configuration revision is not part of this protocol revision.");
      const datasetRevisionId = command.datasetRevisionId || protocol.datasetRevisionId;
      if (datasetRevisionId !== protocol.datasetRevisionId) throw new Error("Dataset revision differs from the protocol's frozen dataset.");
      const run = { id: command.runId, protocolRevisionId: protocol.id, configurationRevisionId, datasetRevisionId, status: "planned", replayOfRunId: command.replayOfRunId || null, createdAt: now, startedAt: null, endedAt: null, result: null, effectiveParameters: clone(command.effectiveParameters || {}), environment: clone(command.environment || {}) };
      if (run.replayOfRunId) {
        const source = find(state.runs, run.replayOfRunId, "Source run");
        if (source.id === run.id) throw new Error("A run cannot replay itself.");
      }
      appendUnique(state.runs, run, "run");
      addProvenance(state, { id: command.provenanceId || run.id + ":planned", activity: "plan-run", used: [run.protocolRevisionId, run.configurationRevisionId, run.datasetRevisionId], generated: [run.id], agentId, at: now });
      return run;
    }
    case "REPLAY_RUN": {
      const source = find(state.runs, command.sourceRunId, "Source run");
      if (!["completed", "failed", "cancelled"].includes(source.status)) throw new Error("Only a terminal run can be replayed.");
      if (command.runId === source.id) throw new Error("A replay must have a new run identity.");
      const protocol = find(state.protocolRevisions, source.protocolRevisionId, "Protocol revision");
      return execute(state, { ...command, type: "PLAN_RUN", protocolRevisionId: protocol.id, configurationRevisionId: command.configurationRevisionId || source.configurationRevisionId, datasetRevisionId: command.datasetRevisionId || source.datasetRevisionId, replayOfRunId: source.id, at: now, agentId });
    }
    case "START_RUN": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "planned") throw new Error("Only a planned run can start.");
      run.status = "running"; run.startedAt = now;
      addProvenance(state, { id: command.provenanceId || run.id + ":started", activity: "start-run", used: [run.id], generated: [], agentId, at: now });
      return run;
    }
    case "FINISH_RUN": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "running") throw new Error("Only a running run can finish.");
      run.status = "completed"; run.endedAt = now; run.result = clone(command.result);
      addProvenance(state, { id: command.provenanceId || run.id + ":completed", activity: "finish-run", used: [run.id], generated: command.resultArtifactIds || [], agentId, at: now });
      return run;
    }
    case "FAIL_RUN":
    case "CANCEL_RUN": {
      const run = find(state.runs, command.runId, "Run");
      const allowed = command.type === "FAIL_RUN" ? run.status === "running" : ["planned", "running"].includes(run.status);
      if (!allowed) throw new Error("Illegal run terminal transition.");
      run.status = command.type === "FAIL_RUN" ? "failed" : "cancelled"; run.endedAt = now;
      if (command.error) run.error = String(command.error);
      addProvenance(state, { id: command.provenanceId || run.id + ":" + run.status, activity: run.status, used: [run.id], generated: [], agentId, at: now });
      return run;
    }
    case "EVALUATE_RUN": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "completed") throw new Error("Only a completed run can be evaluated.");
      const evaluation = { id: command.evaluationId, runId: run.id, evaluatorId: agentId, method: command.method || "human", value: clone(command.value), createdAt: now };
      appendUnique(state.evaluations, evaluation, "evaluation");
      addProvenance(state, { id: command.provenanceId || evaluation.id + ":created", activity: "evaluate-run", used: [run.id], generated: [evaluation.id], agentId, at: now });
      return evaluation;
    }
    default: throw new Error("Unknown experiment command: " + command.type);
  }
}

export function applyExperimentCommand(current, command) {
  if (!command || typeof command !== "object") throw new TypeError("A command object is required.");
  assertNoSecretMaterial(command, "$command");
  const state = createFormalExperimentState(current);
  const key = command.idempotencyKey || null;
  if (key) {
    const existing = state.idempotency.find(entry => entry.id === key);
    if (existing) {
      if (existing.commandCanonical !== canonicalSerialize(command)) throw new Error("Idempotency key was already used for a different command.");
      return state;
    }
  }
  execute(state, command);
  validateFormalExperimentState(state);
  if (key) state.idempotency.push({ id: key, commandCanonical: canonicalSerialize(command), createdAt: command.at || new Date().toISOString() });
  return state;
}
