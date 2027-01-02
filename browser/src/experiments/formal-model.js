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
  const source = value ?? {};
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new TypeError("Formal experiment state must be an object.");
  }
  if (source.schemaVersion !== undefined && source.schemaVersion !== 1) {
    throw new Error("Unsupported formal experiment schema version: " + source.schemaVersion);
  }
  const allowed = new Set(["schemaVersion", ...collections]);
  for (const key of Object.keys(source)) {
    if (!allowed.has(key)) throw new Error("Unknown formal experiment state field: " + key);
  }
  const state = { schemaVersion: 1 };
  for (const key of collections) {
    if (source[key] !== undefined && !Array.isArray(source[key])) {
      throw new TypeError("Formal experiment state collection must be an array: " + key);
    }
    state[key] = source[key] === undefined ? [] : clone(source[key]);
  }
  // Backward-compatible normalization for WorkSessions created before item capture existed.
  for (const session of state.workSessions) if (session.items === undefined) session.items = [];
  for (const run of state.runs) {
    if (run.checkpointVersion === undefined) run.checkpointVersion = run.status === "completed" ? 0 : 1;
    // Keep legacy aggregate results opaque; only checkpointVersion 1 uses the item-level contract.
    if (run.results === undefined) run.results = [];
    if (run.executionId === undefined) run.executionId = null;
    if (run.inFlightItemId === undefined) run.inFlightItemId = null;
    if (run.indeterminateItemIds === undefined) run.indeterminateItemIds = [];
  }
  return state;
}

function assertJsonValue(value, path = "$", ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(path + " contains a non-finite number.");
    return;
  }
  if (typeof value !== "object") throw new TypeError(path + " is not JSON-compatible.");
  if (ancestors.has(value)) throw new TypeError(path + " contains a circular reference.");
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError(path + " must contain only plain JSON objects.");
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) throw new TypeError(path + " contains a sparse array.");
      assertJsonValue(value[index], path + "[" + index + "]", ancestors);
    }
  } else {
    for (const [key, nested] of Object.entries(value)) assertJsonValue(nested, path + "." + key, ancestors);
  }
  ancestors.delete(value);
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

function validateProductContext(value, label) {
  if (value === null || value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be an object.");
  for (const key of Object.keys(value)) {
    if (!["productId", "descriptorVersion", "descriptorSchemaVersion", "descriptorFingerprint", "extensionVersions"].includes(key)) {
      throw new Error(label + " contains an unsupported field: " + key);
    }
  }
  requireId(value.productId, label + ".productId");
  requireId(value.descriptorVersion, label + ".descriptorVersion");
  if (!/^\d+\.\d+\.\d+(?:[+-][0-9A-Za-z.-]+)?$/.test(value.descriptorVersion)) {
    throw new TypeError(label + ".descriptorVersion must be semantic versioning.");
  }
  if (!Number.isInteger(value.descriptorSchemaVersion) || value.descriptorSchemaVersion < 1) {
    throw new TypeError(label + ".descriptorSchemaVersion must be a positive integer.");
  }
  if (typeof value.descriptorFingerprint !== "string" || !/^sha256:[a-f0-9]{64}$/i.test(value.descriptorFingerprint)) {
    throw new TypeError(label + ".descriptorFingerprint must be a SHA-256 fingerprint.");
  }
  const extensionVersions = value.extensionVersions ?? {};
  if (!extensionVersions || typeof extensionVersions !== "object" || Array.isArray(extensionVersions)) {
    throw new TypeError(label + ".extensionVersions must be an object.");
  }
  for (const [extensionId, version] of Object.entries(extensionVersions)) {
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(extensionId)) throw new TypeError(label + " has an invalid extension identifier: " + extensionId);
    requireId(version, label + ".extensionVersions[" + extensionId + "]");
    if (!/^\d+\.\d+\.\d+(?:[+-][0-9A-Za-z.-]+)?$/.test(version)) throw new TypeError(label + " has an invalid extension version: " + extensionId);
  }
  return clone({ ...value, extensionVersions });
}

function addProvenance(state, { id, activity, used = [], generated = [], agentId = null, at }) {
  appendUnique(state.provenance, { id, activity, used: [...used], generated: [...generated], agentId, at }, "provenance");
}

export function validateFormalExperimentState(value) {
  const state = createFormalExperimentState(value);
  assertJsonValue(state);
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
    if (revision.contentFingerprint !== hashContent(revision.content)) throw new Error("Experience revision content fingerprint mismatch.");
  }
  for (const session of state.workSessions) {
    if (!experiences.has(session.experienceId)) throw new Error("Work session references an unknown experience.");
    if (!["active", "closed"].includes(session.status)) throw new Error("Invalid work session status.");
    if (!Array.isArray(session.items ?? [])) throw new Error("Work session items must be an array.");
    uniqueById(session.items ?? [], "work session item");
    for (const item of session.items ?? []) {
      if (!Object.hasOwn(item, "payload")) throw new Error("A work session item must preserve its payload.");
      assertJsonValue(item.payload, "workSession.items[" + item.id + "].payload");
      assertNoSecretMaterial(item.payload, "workSession.items[" + item.id + "].payload");
    }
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
    const productContext = validateProductContext(revision.productContext, "Configuration revision product context");
    if (revision.contentFingerprint !== hashContent(revision.content)) {
      throw new Error("Configuration revision content fingerprint mismatch.");
    }
  }
  for (const dataset of state.datasets) {
    if (dataset.headRevisionId) revisionFor(state, "datasetRevisions", dataset.headRevisionId, dataset.id, "datasetId", "Dataset");
  }
  for (const revision of state.datasetRevisions) {
    if (!datasets.has(revision.datasetId)) throw new Error("Orphan dataset revision.");
    if (revision.contentFingerprint !== hashContent(revision.items)) throw new Error("Dataset revision content fingerprint mismatch.");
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
    const protocolFingerprint = hashContent({
      experienceRevisionId: revision.experienceRevisionId,
      configurationRevisionIds: revision.configurationRevisionIds,
      datasetRevisionId: revision.datasetRevisionId,
      conditions: revision.conditions || {}
    });
    if (revision.contentFingerprint !== protocolFingerprint) throw new Error("Protocol revision content fingerprint mismatch.");
    if (!Array.isArray(revision.configurationRevisionIds) || revision.configurationRevisionIds.length === 0
      || new Set(revision.configurationRevisionIds).size !== revision.configurationRevisionIds.length) {
      throw new Error("Protocol revision must declare unique configuration revisions.");
    }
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
    const runConfiguration = find(state.configurationRevisions, run.configurationRevisionId, "Configuration revision");
    if (canonicalSerialize(run.productContext ?? null) !== canonicalSerialize(runConfiguration.productContext ?? null)) {
      throw new Error("Run product descriptor context differs from its frozen configuration revision.");
    }
    validateProductContext(run.productContext, "Run product context");
    if (run.batchId !== null && run.batchId !== undefined) requireId(run.batchId, "run batch id");
    if (!["planned", "running", "completed", "failed", "cancelled"].includes(run.status)) throw new Error("Invalid run status.");
    if (!Array.isArray(run.results) || ![0, 1].includes(run.checkpointVersion)
      || !Array.isArray(run.indeterminateItemIds)) throw new Error("Invalid Run checkpoint data.");
    if (run.executionId !== null) requireId(run.executionId, "run execution id");
    if (run.executionId !== null && run.status !== "running") throw new Error("Only a running Run can own an execution lease.");
    const runDataset = find(state.datasetRevisions, run.datasetRevisionId, "Run dataset revision");
    const recordedItems = new Set();
    for (const result of run.results) {
      if (run.checkpointVersion === 1 && !runDataset.items.some(item => item.id === result.datasetItemId)) throw new Error("Run result references an item outside its frozen dataset.");
      if (recordedItems.has(result.datasetItemId)) throw new Error("A Run cannot record the same dataset item twice.");
      recordedItems.add(result.datasetItemId);
    }
    const indeterminateItems = new Set();
    for (const itemId of run.indeterminateItemIds) {
      if (!runDataset.items.some(item => item.id === itemId)) throw new Error("An indeterminate Run item must belong to its frozen dataset.");
      if (recordedItems.has(itemId) || indeterminateItems.has(itemId)) throw new Error("A Run item cannot be both checkpointed and indeterminate, or indeterminate twice.");
      indeterminateItems.add(itemId);
    }
    if (run.inFlightItemId !== null) {
      if (!runDataset.items.some(item => item.id === run.inFlightItemId)) throw new Error("An in-flight Run item must belong to its frozen dataset.");
      if (recordedItems.has(run.inFlightItemId) || indeterminateItems.has(run.inFlightItemId)) throw new Error("An in-flight Run item cannot already be checkpointed or indeterminate.");
      if (run.status !== "running" || !run.executionId) throw new Error("An in-flight Run item requires its active execution lease.");
    }
    if (run.status !== "running" && run.inFlightItemId !== null) throw new Error("Only a running Run can have an in-flight item.");
    if (indeterminateItems.size && !["failed", "cancelled"].includes(run.status)) throw new Error("Only a failed or cancelled Run can contain indeterminate items.");
    if (run.status === "completed" && (indeterminateItems.size || run.inFlightItemId !== null)) throw new Error("A completed Run cannot contain uncertain items.");
    if (run.status === "completed" && run.checkpointVersion === 1 && recordedItems.size !== runDataset.items.length) throw new Error("A completed Run must contain one result for every dataset item.");
    if (run.status === "planned" && (run.startedAt || run.endedAt)) throw new Error("A planned run cannot have start or end timestamps.");
    if (run.status === "running" && (!run.startedAt || run.endedAt)) throw new Error("A running run requires a start timestamp and no end timestamp.");
    if (["completed", "failed"].includes(run.status) && (!run.startedAt || !run.endedAt)) throw new Error("A completed or failed run requires start and end timestamps.");
    if (run.status === "cancelled" && !run.endedAt) throw new Error("A cancelled run requires an end timestamp.");
    if (run.replayOfRunId) {
      const source = find(state.runs, run.replayOfRunId, "Source run");
      if (source.id === run.id || !["completed", "failed", "cancelled"].includes(source.status)) {
        throw new Error("A replay must reference a different terminal source run.");
      }
    }
  }
  const runBatches = new Map();
  for (const run of state.runs) {
    if (!run.batchId) continue;
    if (!runBatches.has(run.batchId)) runBatches.set(run.batchId, []);
    runBatches.get(run.batchId).push(run);
  }
  for (const [batchId, runs] of runBatches) {
    const protocol = find(state.protocolRevisions, runs[0].protocolRevisionId, "Batch protocol revision");
    if (runs.some(run => run.protocolRevisionId !== protocol.id || run.datasetRevisionId !== protocol.datasetRevisionId)) {
      throw new Error("A run batch must share one protocol revision and its frozen dataset.");
    }
    const configurationIds = runs.map(run => run.configurationRevisionId);
    if (new Set(configurationIds).size !== configurationIds.length
      || configurationIds.length !== protocol.configurationRevisionIds.length
      || protocol.configurationRevisionIds.some(id => !configurationIds.includes(id))) {
      throw new Error("A run batch must contain exactly one run for every protocol configuration.");
    }
    for (const run of runs) {
      if (run.replayOfRunId) {
        const source = find(state.runs, run.replayOfRunId, "Source run");
        if (source.protocolRevisionId !== protocol.id
          || source.configurationRevisionId !== run.configurationRevisionId
          || source.datasetRevisionId !== run.datasetRevisionId) {
          throw new Error("A batch replay must preserve the terminal source run's protocol, configuration, and dataset.");
        }
      }
    }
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
      const parent = config.headRevisionId ? find(state.configurationRevisions, config.headRevisionId, "Parent configuration revision") : null;
      const productContext = validateProductContext(command.productContext ?? parent?.productContext ?? null, "Configuration product context");
      const content = clone(command.content);
      const revision = { id: command.revisionId, configurationId: config.id, parentRevisionId: command.parentRevisionId ?? config.headRevisionId, content, productContext, contentFingerprint: hashContent(content), createdAt: now, createdBy: agentId };
      if (revision.parentRevisionId) revisionFor(state, "configurationRevisions", revision.parentRevisionId, config.id, "configurationId", "Parent configuration");
      appendUnique(state.configurationRevisions, revision, "configuration revision");
      config.headRevisionId = revision.id;
      addProvenance(state, { id: command.provenanceId || revision.id + ":created", activity: "revise-configuration", used: revision.parentRevisionId ? [revision.parentRevisionId] : [], generated: [revision.id], agentId, at: now });
      return revision;
    }
    case "CREATE_DATASET": {
      const dataset = { id: command.datasetId, name: command.name || "", headRevisionId: null, createdAt: now };
      appendUnique(state.datasets, dataset, "dataset");
      return execute(state, { ...command, type: "REVISE_DATASET", revisionId: command.revisionId, items: command.items || [], sourceWorkSessionId: command.sourceWorkSessionId || null, at: now, agentId });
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
      const session = { id: command.workSessionId, experienceId: experience.id, configurationRevisionId: command.configurationRevisionId || null, status: "active", startedAt: now, endedAt: null, items: [], metadata: clone(command.metadata || {}) };
      if (session.configurationRevisionId) {
        const revision = find(state.configurationRevisions, session.configurationRevisionId, "Configuration revision");
        if (find(state.configurations, revision.configurationId, "Configuration").experienceId !== experience.id) throw new Error("Work session configuration belongs to another experience.");
      }
      appendUnique(state.workSessions, session, "work session");
      addProvenance(state, { id: command.provenanceId || session.id + ":created", activity: "create-work-session", used: session.configurationRevisionId ? [session.configurationRevisionId] : [experience.headRevisionId], generated: [session.id], agentId, at: now });
      return session;
    }
    case "APPEND_WORK_SESSION_ITEM": {
      const session = find(state.workSessions, command.workSessionId, "Work session");
      if (session.status !== "active") throw new Error("Only an active work session can receive new items.");
      if (!Object.hasOwn(command, "payload")) throw new TypeError("A work session item payload is required.");
      const item = { id: command.itemId, payload: clone(command.payload), source: clone(command.source ?? null), createdAt: now, createdBy: agentId };
      appendUnique(session.items, item, "work session item");
      addProvenance(state, { id: command.provenanceId || session.id + ":" + item.id + ":captured", activity: "capture-work-session-item", used: [session.id], generated: [item.id], agentId, at: now });
      return item;
    }
    case "CREATE_DATASET_FROM_WORK_SESSION": {
      const session = find(state.workSessions, command.workSessionId, "Source work session");
      if (session.status !== "closed") throw new Error("Close the work session before freezing it as a dataset.");
      const selectedIds = command.itemIds === undefined ? (session.items ?? []).map(item => item.id) : command.itemIds;
      if (!Array.isArray(selectedIds) || !selectedIds.length || new Set(selectedIds).size !== selectedIds.length) {
        throw new Error("Dataset creation requires unique selected work session item identifiers.");
      }
      const items = selectedIds.map(id => {
        const captured = find(session.items, id, "Work session item");
        return { id: captured.id, payload: clone(captured.payload), source: clone(captured.source), capturedAt: captured.createdAt };
      });
      return execute(state, {
        type: "CREATE_DATASET", datasetId: command.datasetId, revisionId: command.revisionId,
        name: command.name || "Dataset — " + session.id, items, sourceWorkSessionId: session.id,
        at: now, agentId, provenanceId: command.provenanceId
      });
    }
    case "CLOSE_WORK_SESSION": {
      const session = find(state.workSessions, command.workSessionId, "Work session");
      if (session.status !== "active") throw new Error("Only an active work session can be closed.");
      session.status = "closed"; session.endedAt = now;
      addProvenance(state, { id: command.provenanceId || session.id + ":closed", activity: "close-work-session", used: [session.id], generated: [], agentId, at: now });
      return session;
    }
    case "REPLAY_PROTOCOL_RUNS": {
      requireId(command.sourceBatchId, "source run batch id");
      const sourceRuns = state.runs.filter(run => run.batchId === command.sourceBatchId);
      if (!sourceRuns.length) throw new Error("Source run batch not found.");
      if (sourceRuns.some(run => !["completed", "failed", "cancelled"].includes(run.status))) {
        throw new Error("Every source run in a batch replay must be terminal.");
      }
      const protocolRevisionId = sourceRuns[0].protocolRevisionId;
      const runsByConfiguration = new Map(sourceRuns.map(run => [run.configurationRevisionId, run]));
      if (!Array.isArray(command.runs) || command.runs.length !== sourceRuns.length) {
        throw new Error("A batch replay must provide one new run for each source configuration.");
      }
      const replayRuns = command.runs.map(item => {
        const source = runsByConfiguration.get(item.configurationRevisionId);
        if (!source) throw new Error("A batch replay configuration does not match its source batch.");
        return { ...item, replayOfRunId: source.id };
      });
      return execute(state, {
        type: "PLAN_PROTOCOL_RUNS",
        batchId: command.batchId,
        protocolRevisionId,
        runs: replayRuns,
        at: command.at || now,
        agentId
      });
    }
    case "PLAN_PROTOCOL_RUNS": {
      const protocol = find(state.protocolRevisions, command.protocolRevisionId, "Protocol revision");
      requireId(command.batchId, "run batch id");
      if (state.runs.some(run => run.batchId === command.batchId)) throw new Error("Run batch identifier already exists.");
      if (!Array.isArray(command.runs) || command.runs.length !== protocol.configurationRevisionIds.length) {
        throw new Error("A protocol batch must plan exactly one run for every configuration revision.");
      }
      const configurationIds = command.runs.map(item => item.configurationRevisionId);
      if (new Set(configurationIds).size !== configurationIds.length
        || protocol.configurationRevisionIds.some(id => !configurationIds.includes(id))) {
        throw new Error("A protocol batch must cover each declared configuration revision exactly once.");
      }
      const runIds = command.runs.map(item => item.runId);
      if (runIds.some(id => typeof id !== "string" || !id.trim()) || new Set(runIds).size !== runIds.length) {
        throw new Error("A protocol batch requires unique run identifiers.");
      }
      return command.runs.map(item => execute(state, {
        ...item,
        type: "PLAN_RUN",
        protocolRevisionId: protocol.id,
        datasetRevisionId: protocol.datasetRevisionId,
        batchId: command.batchId,
        at: command.at || now,
        agentId
      }));
    }
    case "PLAN_RUN": {
      const protocol = find(state.protocolRevisions, command.protocolRevisionId, "Protocol revision");
      if (command.batchId !== undefined && command.batchId !== null) requireId(command.batchId, "run batch id");
      const configurationRevisionId = command.configurationRevisionId || protocol.configurationRevisionIds[0];
      if (!protocol.configurationRevisionIds.includes(configurationRevisionId)) throw new Error("Configuration revision is not part of this protocol revision.");
      const datasetRevisionId = command.datasetRevisionId || protocol.datasetRevisionId;
      if (datasetRevisionId !== protocol.datasetRevisionId) throw new Error("Dataset revision differs from the protocol's frozen dataset.");
      const configuration = find(state.configurationRevisions, configurationRevisionId, "Configuration revision");
      const run = { id: command.runId, batchId: command.batchId || null, protocolRevisionId: protocol.id, configurationRevisionId, datasetRevisionId, productContext: clone(configuration.productContext ?? null), status: "planned", replayOfRunId: command.replayOfRunId || null, createdAt: now, startedAt: null, endedAt: null, result: null, results: [], checkpointVersion: 1, executionId: null, inFlightItemId: null, indeterminateItemIds: [], effectiveParameters: clone(command.effectiveParameters || {}), environment: clone(command.environment || {}) };
      if (run.replayOfRunId) {
        const source = find(state.runs, run.replayOfRunId, "Source run");
        if (source.id === run.id) throw new Error("A run cannot replay itself.");
        if (!["completed", "failed", "cancelled"].includes(source.status)) {
          throw new Error("Only a terminal source run can be replayed.");
        }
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
      requireId(command.executionId, "run execution id");
      if (state.runs.some(candidate => candidate.id !== run.id && candidate.executionId === command.executionId)) throw new Error("Run execution ids must be unique.");
      run.status = "running"; run.startedAt = now; run.executionId = command.executionId;
      addProvenance(state, { id: command.provenanceId || run.id + ":started:" + command.executionId, activity: "start-run", used: [run.id], generated: [], agentId, at: now });
      return run;
    }
    case "START_RUN_ITEM": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "running" || run.executionId !== command.executionId) throw new Error("The Run execution lease is no longer active.");
      if (run.inFlightItemId !== null) throw new Error("A Run item is already in flight.");
      requireId(command.datasetItemId, "dataset item id");
      requireId(command.executionId, "run execution id");
      const dataset = find(state.datasetRevisions, run.datasetRevisionId, "Run dataset revision");
      if (!dataset.items.some(item => item.id === command.datasetItemId)) throw new Error("Run item is outside its frozen dataset.");
      if (run.results.some(item => item.datasetItemId === command.datasetItemId)) throw new Error("A completed dataset item cannot be started again.");
      if (run.indeterminateItemIds.includes(command.datasetItemId)) throw new Error("An indeterminate dataset item requires explicit retry authorization.");
      run.inFlightItemId = command.datasetItemId;
      addProvenance(state, { id: command.provenanceId || run.id + ":item-started:" + command.datasetItemId + ":" + command.executionId, activity: "start-run-item", used: [run.id, dataset.id], generated: [], agentId, at: now });
      return run;
    }
    case "APPEND_RUN_RESULT": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "running" || run.executionId !== command.executionId) throw new Error("The Run execution lease is no longer active.");
      const dataset = find(state.datasetRevisions, run.datasetRevisionId, "Run dataset revision");
      if (!dataset.items.some(item => item.id === command.result?.datasetItemId)) throw new Error("Run result references an item outside its frozen dataset.");
      if (run.inFlightItemId !== command.result.datasetItemId) throw new Error("Run result does not match the currently in-flight dataset item.");
      if (run.results.some(item => item.datasetItemId === command.result.datasetItemId)) throw new Error("A Run cannot record the same dataset item twice.");
      run.results.push(clone(command.result));
      run.inFlightItemId = null;
      addProvenance(state, { id: command.provenanceId || run.id + ":item:" + command.result.datasetItemId, activity: "record-run-item", used: [run.id, dataset.id], generated: [], agentId, at: now });
      return run;
    }
    case "FINISH_RUN": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "running") throw new Error("Only a running run can finish.");
      if (run.executionId !== command.executionId) throw new Error("The Run execution lease is no longer active.");
      if (run.inFlightItemId !== null || run.indeterminateItemIds.length) throw new Error("A Run cannot finish while an item is in flight or indeterminate.");
      const dataset = find(state.datasetRevisions, run.datasetRevisionId, "Run dataset revision");
      if (run.checkpointVersion === 1 && (run.results.length !== dataset.items.length || dataset.items.some(item => !run.results.some(result => result.datasetItemId === item.id)))) {
        throw new Error("A Run cannot finish until every frozen dataset item has a recorded result.");
      }
      run.status = "completed"; run.endedAt = now; run.checkpointVersion = 1; run.executionId = null;
      run.result = { ...clone(command.result || {}), itemCount: run.results.length, items: clone(run.results) };
      addProvenance(state, { id: command.provenanceId || run.id + ":completed", activity: "finish-run", used: [run.id], generated: command.resultArtifactIds || [], agentId, at: now });
      return run;
    }
    case "RESUME_RUN": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "failed") throw new Error("Only a failed run can be resumed.");
      if (state.runs.some(candidate => candidate.replayOfRunId === run.id)) throw new Error("A Run referenced by a replay cannot be resumed; create a new replay instead.");
      if (run.inFlightItemId !== null || run.indeterminateItemIds.length) throw new Error("Indeterminate Run items require explicit retry authorization before resuming.");
      requireId(command.executionId, "run execution id");
      if (state.runs.some(candidate => candidate.id !== run.id && candidate.executionId === command.executionId)) throw new Error("Run execution ids must be unique.");
      run.status = "running"; run.endedAt = null; run.error = null; run.checkpointVersion = 1; run.executionId = command.executionId;
      addProvenance(state, { id: command.provenanceId || run.id + ":resumed:" + command.executionId, activity: "resume-run", used: [run.id], generated: [], agentId, at: now });
      return run;
    }
    case "RECOVER_RUN": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "running" || run.executionId !== command.executionId) throw new Error("Only the current Run execution can be recovered.");
      if (run.inFlightItemId && !run.indeterminateItemIds.includes(run.inFlightItemId)) run.indeterminateItemIds.push(run.inFlightItemId);
      run.inFlightItemId = null;
      run.executionId = null;
      run.status = "failed"; run.endedAt = now;
      run.error = String(command.reason || "Execution interrupted; review partial results before retrying uncertain items.");
      addProvenance(state, { id: command.provenanceId || run.id + ":recovered:" + now, activity: "recover-run", used: [run.id], generated: [], agentId, at: now });
      return run;
    }
    case "RETRY_RUN_ITEM": {
      const run = find(state.runs, command.runId, "Run");
      if (run.status !== "failed") throw new Error("Only a failed Run can authorize an indeterminate item retry.");
      if (!run.indeterminateItemIds.includes(command.datasetItemId)) throw new Error("The dataset item is not indeterminate for this Run.");
      run.indeterminateItemIds = run.indeterminateItemIds.filter(id => id !== command.datasetItemId);
      addProvenance(state, { id: command.provenanceId || run.id + ":retry-authorized:" + command.datasetItemId + ":" + now, activity: "authorize-run-item-retry", used: [run.id], generated: [], agentId, at: now });
      return run;
    }
    case "FAIL_RUN":
    case "CANCEL_RUN": {
      const run = find(state.runs, command.runId, "Run");
      const allowed = command.type === "FAIL_RUN" ? run.status === "running" : ["planned", "running"].includes(run.status);
      if (!allowed) throw new Error("Illegal run terminal transition.");
      if (run.status === "running" && run.executionId !== command.executionId) throw new Error("The Run execution lease is no longer active.");
      if (run.inFlightItemId && !run.indeterminateItemIds.includes(run.inFlightItemId)) run.indeterminateItemIds.push(run.inFlightItemId);
      run.inFlightItemId = null;
      run.executionId = null;
      run.status = command.type === "FAIL_RUN" ? "failed" : "cancelled"; run.endedAt = now;
      if (command.error) run.error = String(command.error);
      addProvenance(state, { id: command.provenanceId || run.id + ":" + run.status + ":" + (command.executionId || now), activity: run.status, used: [run.id], generated: [], agentId, at: now });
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
  assertJsonValue(command, "$command");
  assertNoSecretMaterial(command, "$command");
  const state = createFormalExperimentState(current);
  validateFormalExperimentState(state);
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
