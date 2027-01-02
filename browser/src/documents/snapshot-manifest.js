const SCHEMA_VERSION = 1;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const KEY_PREFIX = "document-snapshot-manifest:";

function requireId(value, label) {
  if (typeof value !== "string" || !ID.test(value)) throw new TypeError(label + " invalide.");
  return value;
}

function validateReference(reference, projectId, resourceId) {
  if (!reference || reference.projectId !== projectId || reference.resourceId !== resourceId ||
      !ID.test(reference.revisionId || "") || !DIGEST.test(reference.digest || "") ||
      (reference.gatewayId !== undefined && !ID.test(reference.gatewayId)) ||
      (reference.machineId !== undefined && !/^machine:[a-f0-9]{64}$/.test(reference.machineId))) {
    throw new Error("Référence de snapshot invalide ou rattachée à une autre ressource.");
  }
  return Object.freeze({
    projectId, resourceId, revisionId: reference.revisionId, digest: reference.digest,
    ...(reference.gatewayId ? { gatewayId: reference.gatewayId } : {}),
    ...(reference.machineId ? { machineId: reference.machineId } : {}),
    byteLength: Number.isSafeInteger(reference.byteLength) && reference.byteLength >= 0
      ? reference.byteLength : null,
    createdAt: typeof reference.createdAt === "string" ? reference.createdAt : new Date().toISOString()
  });
}

function readRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Lecture du manifeste documentaire impossible."));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error("Transaction du manifeste interrompue."));
    transaction.onerror = () => reject(transaction.error || new Error("Échec de transaction du manifeste."));
  });
}

function normalizeManifest(value, projectId, resourceId) {
  if (value === undefined) return { schemaVersion: SCHEMA_VERSION, revision: 0, projectId, resourceId, references: [] };
  if (!value || value.schemaVersion !== SCHEMA_VERSION || value.projectId !== projectId ||
      value.resourceId !== resourceId || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !Array.isArray(value.references)) {
    throw new Error("Manifeste de snapshots invalide ; il est conservé sans écrasement.");
  }
  const seen = new Map();
  const references = value.references.map(item => {
    const reference = validateReference(item, projectId, resourceId);
    const previous = seen.get(reference.revisionId);
    if (previous && previous.digest !== reference.digest) {
      throw new Error("Deux contenus concurrents revendiquent la même révision documentaire.");
    }
    if (previous) throw new Error("Référence de révision dupliquée dans le manifeste.");
    seen.set(reference.revisionId, reference);
    return reference;
  });
  return { schemaVersion: SCHEMA_VERSION, revision: value.revision, projectId, resourceId, references };
}

function manifestKey(projectId, resourceId) {
  return KEY_PREFIX + projectId + ":" + resourceId;
}

/**
 * Append-only project snapshot references. The IndexedDB settings store already
 * exists, so this adds no schema migration and never rewrites document payloads.
 */
export async function appendProjectSnapshotReference(database, productId, reference, {
  expectedManifestRevision
} = {}) {
  requireId(productId, "productId");
  const projectId = requireId(reference?.projectId, "projectId");
  const resourceId = requireId(reference?.resourceId, "resourceId");
  const normalized = validateReference(reference, projectId, resourceId);
  if (expectedManifestRevision !== undefined &&
      (!Number.isSafeInteger(expectedManifestRevision) || expectedManifestRevision < 0)) {
    throw new TypeError("expectedManifestRevision invalide.");
  }
  if (!database || typeof database.transaction !== "function") throw new TypeError("Base IndexedDB requise.");
  const key = manifestKey(projectId, resourceId);
  const transaction = database.transaction("settings", "readwrite");
  const done = transactionDone(transaction);
  const store = transaction.objectStore("settings");
  let existing;
  try {
    existing = await readRequest(store.get([productId, key]));
  } catch (error) {
    await done.catch(() => {});
    throw error;
  }
  const manifest = normalizeManifest(existing?.value, projectId, resourceId);
  if (expectedManifestRevision !== undefined && manifest.revision !== expectedManifestRevision) {
    transaction.abort();
    await done.catch(() => {});
    throw new Error("Le manifeste a changé dans un autre onglet ; rechargez-le avant publication.");
  }
  const sameRevision = manifest.references.find(item => item.revisionId === normalized.revisionId);
  if (sameRevision) {
    if (sameRevision.digest !== normalized.digest) {
      transaction.abort();
      await done.catch(() => {});
      throw new Error("Cette révision est déjà liée à un autre contenu immuable.");
    }
    await done;
    return Object.freeze({ ...manifest, references: Object.freeze([...manifest.references]), idempotent: true });
  }
  const next = {
    schemaVersion: SCHEMA_VERSION,
    revision: manifest.revision + 1,
    projectId, resourceId,
    references: [...manifest.references, normalized]
  };
  store.put({
    productId, key, projectId, value: next,
    schemaVersion: existing?.schemaVersion ?? 1,
    updatedAt: new Date().toISOString()
  });
  await done;
  return Object.freeze({ ...next, references: Object.freeze([...next.references]), idempotent: false });
}

export async function loadProjectSnapshotManifest(database, productId, projectId, resourceId) {
  requireId(productId, "productId");
  requireId(projectId, "projectId");
  requireId(resourceId, "resourceId");
  if (!database || typeof database.transaction !== "function") throw new TypeError("Base IndexedDB requise.");
  const key = manifestKey(projectId, resourceId);
  const transaction = database.transaction("settings", "readonly");
  const record = await readRequest(transaction.objectStore("settings").get([productId, key]));
  const manifest = normalizeManifest(record?.value, projectId, resourceId);
  return Object.freeze({ ...manifest, references: Object.freeze([...manifest.references]) });
}

export async function findProjectSnapshotReference(database, productId, projectId, resourceId, revisionId) {
  requireId(revisionId, "revisionId");
  const manifest = await loadProjectSnapshotManifest(database, productId, projectId, resourceId);
  return manifest.references.find(reference => reference.revisionId === revisionId) || null;
}
