import { getSetting, listSettings } from "../storage/indexeddb.js";
import { validateWorkflow, executeWorkflow } from "../workflows/engine.js";

const ID = /^[a-zA-Z0-9][a-zA-Z0-9.@:_-]{0,159}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,79}$/;
const FORBIDDEN_KEY = /^(?:secret|secrets|password|passwd|token|accessToken|refreshToken|apiKey|authorization|privateKey|credentials?)$/i;
const releasePrefix = scopeId => "harness:release:" + scopeId + ":";
const activeKey = scopeId => "harness:active:" + scopeId;
const clone = value => structuredClone(value);

function requireId(value, label) {
  if (typeof value !== "string" || !ID.test(value)) throw new TypeError(label + " invalide.");
}

function assertNoSecrets(value, path = "definition", seen = new Set()) {
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) throw new TypeError("Le harnais doit être un objet JSON sans cycle.");
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) throw new Error("Champ secret interdit dans le manifeste : " + path + "." + key);
    assertNoSecrets(child, path + "." + key, seen);
  }
  seen.delete(value);
}

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Nombre non fini dans le manifeste.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (!value || typeof value !== "object") throw new TypeError("Valeur non JSON dans le manifeste.");
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalize(value[key])).join(",") + "}";
}

async function sha256(value) {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 est indisponible.");
  const bytes = new TextEncoder().encode(canonicalize(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeComponent(component, index) {
  if (!component || typeof component !== "object" || Array.isArray(component)) {
    throw new TypeError("Composant de harnais invalide à l'index " + index + ".");
  }
  requireId(component.id, "component.id");
  if (typeof component.version !== "string" || !VERSION.test(component.version)) throw new TypeError("Version de composant invalide : " + component.id);
  if (typeof component.digest !== "string" || !/^[a-f0-9]{64}$/i.test(component.digest)) throw new TypeError("Empreinte SHA-256 requise pour le composant " + component.id + ".");
  if (!["prompt", "engine", "algorithm", "tool", "schema", "adapter", "data"].includes(component.kind)) throw new TypeError("Type de composant inconnu : " + component.kind);
  if (!["embedded", "external"].includes(component.distribution)) throw new TypeError("Mode de distribution invalide pour " + component.id + ".");
  if (component.distribution === "embedded" && component.redistributionAllowed !== true) throw new Error("La redistribution du composant embarqué " + component.id + " n'est pas autorisée.");
  if (component.distribution === "external" && (typeof component.grantRef !== "string" || !component.grantRef.trim())) throw new Error("Un grant indépendant est requis pour le composant externe " + component.id + ".");
  if (component.kind === "engine") {
    if (typeof component.machineId !== "string" || !/^machine:[a-f0-9]{64}$/.test(component.machineId) ||
        component.engineId !== "engine:" + component.machineId + ":" + component.id) {
      throw new Error("Un composant moteur doit être rattaché à un identifiant de machine et à son engineId global : " + component.id);
    }
  } else if (component.machineId !== undefined || component.engineId !== undefined) {
    throw new Error("Seul un composant moteur peut déclarer machineId et engineId : " + component.id);
  }
  const dependencies = component.dependencies ?? [];
  if (!Array.isArray(dependencies)) throw new TypeError("dependencies doit être un tableau pour " + component.id + ".");
  const seen = new Set();
  const normalizedDependencies = dependencies.map(ref => {
    if (!ref || typeof ref !== "object" || Array.isArray(ref)) throw new TypeError("Référence de dépendance invalide.");
    requireId(ref.id, "dependency.id");
    if (typeof ref.version !== "string" || !VERSION.test(ref.version) || typeof ref.digest !== "string" || !/^[a-f0-9]{64}$/i.test(ref.digest)) throw new TypeError("Une dépendance doit être épinglée par version et empreinte : " + ref.id);
    const key = ref.id + "@" + ref.version + "#" + ref.digest.toLowerCase();
    if (seen.has(key)) throw new Error("Dépendance dupliquée : " + key);
    seen.add(key);
    return { id: ref.id, version: ref.version, digest: ref.digest.toLowerCase() };
  });
  return Object.freeze({
    id: component.id, version: component.version, digest: component.digest.toLowerCase(), kind: component.kind,
    distribution: component.distribution,
    ...(component.distribution === "embedded" ? { redistributionAllowed: true } : { grantRef: component.grantRef }),
    ...(component.kind === "engine" ? { machineId: component.machineId, engineId: component.engineId } : {}),
    dependencies: Object.freeze(normalizedDependencies)
  });
}

export function normalizeHarnessDefinition(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || input.schemaVersion !== 1) throw new TypeError("Le harnais doit déclarer schemaVersion 1.");
  assertNoSecrets(input);
  requireId(input.id, "harness.id");
  if (typeof input.version !== "string" || !VERSION.test(input.version)) throw new TypeError("Version de harnais invalide.");
  if (!input.graph || typeof input.graph !== "object" || Array.isArray(input.graph)) throw new TypeError("Le graphe exécutable du harnais est obligatoire.");
  validateWorkflow(input.graph);
  const components = input.components ?? [];
  if (!Array.isArray(components)) throw new TypeError("components doit être un tableau.");
  const normalized = components.map(normalizeComponent);
  const byId = new Map();
  for (const component of normalized) {
    if (byId.has(component.id)) throw new Error("Identifiant de composant dupliqué : " + component.id);
    byId.set(component.id, component);
  }
  for (const component of normalized) for (const ref of component.dependencies) {
    const target = byId.get(ref.id);
    if (!target || target.version !== ref.version || target.digest !== ref.digest) throw new Error("Dépendance absente ou substituée : " + component.id + " -> " + ref.id);
  }
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error("Cycle dans les dépendances du harnais : " + id);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependencies ?? []) visit(dependency.id);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) visit(id);
  const componentKindById = new Map(normalized.map(component => [component.id, component.kind]));
  for (const step of input.graph.steps) {
    if (step.engineRef && componentKindById.get(step.engineRef) !== "engine") {
      throw new Error("Le moteur référencé par l'étape " + step.id + " n'est pas déclaré dans le manifeste : " + step.engineRef);
    }
    const algorithmRefs = step.algorithmRefs ?? [];
    if (!Array.isArray(algorithmRefs)) throw new TypeError("algorithmRefs doit être un tableau pour l'étape " + step.id + ".");
    for (const ref of algorithmRefs) if (componentKindById.get(ref) !== "algorithm") {
      throw new Error("L'algorithme référencé par l'étape " + step.id + " n'est pas déclaré : " + ref);
    }
    const promptRefs = step.promptRefs ?? [];
    if (!Array.isArray(promptRefs)) throw new TypeError("promptRefs doit être un tableau pour l'étape " + step.id + ".");
    for (const ref of promptRefs) if (componentKindById.get(ref) !== "prompt") {
      throw new Error("Le prompt référencé par l'étape " + step.id + " n'est pas déclaré : " + ref);
    }
  }
  return Object.freeze({
    schemaVersion: 1, id: input.id, version: input.version, graph: clone(input.graph),
    components: Object.freeze(normalized),
    metadata: input.metadata && typeof input.metadata === "object" ? clone(input.metadata) : {}
  });
}

export async function validateHarnessDefinition(input) {
  const definition = normalizeHarnessDefinition(input);
  const digest = await sha256(definition);
  const embedded = definition.components.filter(component => component.distribution === "embedded");
  const external = definition.components.filter(component => component.distribution === "external");
  return Object.freeze({
    status: "passed", harnessId: definition.id, harnessVersion: definition.version,
    harnessDigest: digest, checkedAt: new Date().toISOString(),
    checks: Object.freeze(["workflow-graph-valid", "component-identities-and-digests-pinned",
      "dependency-closure-complete-and-acyclic", "embedded-components-redistributable",
      "external-components-have-independent-grants", "manifest-contains-no-credentials"]),
    embeddedComponentIds: Object.freeze(embedded.map(component => component.id)),
    externalDependencies: Object.freeze(external.map(({ id, version, digest, grantRef }) => ({ id, version, digest, grantRef })))
  });
}

function transactionResult(db, write) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("settings", "readwrite");
    let result;
    try { result = write(transaction); }
    catch (error) { transaction.abort(); reject(error); return; }
    let requestError = null;
    transaction.addEventListener("error", event => {
      requestError = event.target?.error || transaction.error || requestError;
    });
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(requestError || transaction.error || new Error("Transaction de publication interrompue."));
  });
}

export async function publishHarnessRelease(db, productId, scopeId, definition, { expectedActiveReleaseId = null } = {}) {
  requireId(productId, "productId");
  requireId(scopeId, "scopeId");
  const normalized = normalizeHarnessDefinition(definition);
  const validation = await validateHarnessDefinition(normalized);
  const releaseId = normalized.id + "@" + normalized.version + "-" + validation.harnessDigest.slice(0, 16);
  const release = Object.freeze({
    schemaVersion: 1, releaseId, harnessId: normalized.id, version: normalized.version,
    digest: validation.harnessDigest, definition: normalized, validation, publishedAt: new Date().toISOString()
  });
  const key = releasePrefix(scopeId) + releaseId;
  await transactionResult(db, transaction => {
    const store = transaction.objectStore("settings");
    const pointerRequest = store.get([productId, activeKey(scopeId)]);
    pointerRequest.onsuccess = () => {
      const current = pointerRequest.result?.value?.releaseId ?? null;
      if (current !== expectedActiveReleaseId) { transaction.abort(); return; }
      store.add({ productId, key, projectId: scopeId, value: clone(release), schemaVersion: 1, updatedAt: release.publishedAt });
      store.put({
        productId, key: activeKey(scopeId), projectId: scopeId,
        value: { releaseId, digest: release.digest, updatedAt: release.publishedAt },
        schemaVersion: 1, updatedAt: release.publishedAt
      });
    };
  });
  return release;
}

export async function loadHarnessRelease(db, productId, scopeId, releaseId) {
  requireId(productId, "productId"); requireId(scopeId, "scopeId"); requireId(releaseId, "releaseId");
  return getSetting(db, productId, releasePrefix(scopeId) + releaseId);
}

export async function listHarnessReleases(db, productId, scopeId) {
  requireId(productId, "productId"); requireId(scopeId, "scopeId");
  const prefix = releasePrefix(scopeId);
  const records = await listSettings(db, productId);
  return records.filter(record => record.key.startsWith(prefix)).map(record => record.value)
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export async function loadActiveHarnessRelease(db, productId, scopeId) {
  requireId(productId, "productId"); requireId(scopeId, "scopeId");
  const pointer = await getSetting(db, productId, activeKey(scopeId));
  if (!pointer?.releaseId) return null;
  const release = await loadHarnessRelease(db, productId, scopeId, pointer.releaseId);
  if (!release || release.digest !== pointer.digest) throw new Error("Pointeur actif de harnais incohérent.");
  return release;
}

export async function promoteHarnessRelease(db, productId, scopeId, releaseId, { expectedActiveReleaseId = null } = {}) {
  const release = await loadHarnessRelease(db, productId, scopeId, releaseId);
  if (!release || release.validation?.status !== "passed" || release.validation.harnessDigest !== release.digest) {
    throw new Error("Seul un release validé avec un rapport lié à son empreinte peut être activé.");
  }
  await transactionResult(db, transaction => {
    const store = transaction.objectStore("settings");
    const pointerRequest = store.get([productId, activeKey(scopeId)]);
    pointerRequest.onsuccess = () => {
      const current = pointerRequest.result?.value?.releaseId ?? null;
      if (current !== expectedActiveReleaseId) { transaction.abort(); return; }
      const updatedAt = new Date().toISOString();
      store.put({ productId, key: activeKey(scopeId), projectId: scopeId,
        value: { releaseId, digest: release.digest, updatedAt }, schemaVersion: 1, updatedAt });
    };
  });
  return release;
}

export async function executeHarnessRelease(release, { context = {}, executors = {}, traceContext = {}, maxSteps = 32 } = {}) {
  if (!release?.definition || release.validation?.status !== "passed" || release.validation.harnessDigest !== release.digest) {
    throw new Error("Le release de harnais n'est pas validé ou son empreinte est incohérente.");
  }
  const actualDigest = await sha256(normalizeHarnessDefinition(release.definition));
  if (actualDigest !== release.digest) throw new Error("Le contenu du harnais ne correspond plus à son empreinte.");
  const result = await executeWorkflow(release.definition.graph, { context, executors, maxSteps });
  const algorithmBundle = release.definition.components.filter(component => component.kind === "algorithm")
    .map(({ id, version, digest }) => ({ id, version, digest }));
  const trace = result.trace.map((event, index) => {
    const step = release.definition.graph.steps.find(candidate => candidate.id === event.stepId);
    const declaredEngine = release.definition.components.find(component => component.id === step?.engineRef);
    const engineId = traceContext.engineIdByStep?.[event.stepId] || null;
    const machineId = traceContext.machineIdByStep?.[event.stepId] || null;
    if ((engineId || machineId) && (!engineId || !machineId || !/^machine:[a-f0-9]{64}$/.test(machineId) ||
        !engineId.startsWith("engine:" + machineId + ":") || engineId.length <= ("engine:" + machineId + ":").length)) {
      throw new Error("La résolution effective du moteur n'est pas rattachée à une identité de machine valide.");
    }
    return {
      ...event, eventId: (traceContext.runId || release.releaseId) + ":" + index,
      runId: traceContext.runId || null, branchId: traceContext.branchId || null,
      harnessReleaseId: release.releaseId, harnessDigest: release.digest, algorithmBundle,
      declaredEngineRef: step?.engineRef || null,
      declaredEngineId: declaredEngine?.engineId || null,
      declaredMachineId: declaredEngine?.machineId || null,
      engineId, machineId,
      provider: traceContext.providerByStep?.[event.stepId] || null,
      model: traceContext.modelByStep?.[event.stepId] || null,
      peerId: traceContext.peerByStep?.[event.stepId] || null,
      ownerId: traceContext.ownerByStep?.[event.stepId] || null
    };
  });
  return { values: result.values, trace };
}
