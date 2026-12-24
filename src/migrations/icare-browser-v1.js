import { add, get, readAllFromStore, productDatabaseName } from "../storage/indexeddb.js";
import { migrateLegacyCredentialVault } from "../security/credential-vault.js";

const LEGACY_CREDENTIAL_KEYS = new Set(["credential-encryption-key-v1", "credential-vault-v1"]);

function sourceMetadata(database, store, id) {
  return { database, store, id, schemaVersion: 1 };
}

function sameImportedRecord(existing, metadata, sourceRecord) {
  return existing?.legacySource?.database === metadata.database &&
    existing?.legacySource?.store === metadata.store &&
    existing?.legacySource?.id === metadata.id &&
    JSON.stringify(existing.legacyRecord) === JSON.stringify(sourceRecord);
}

async function addLegacyEnvelope(database, store, envelope, metadata, sourceRecord, report) {
  if (typeof envelope.id !== "string" || !envelope.id) {
    report.conflicts.push({ store, id: null, reason: "missing-id" });
    return;
  }
  const existing = await get(database, store, envelope.id);
  if (existing) {
    if (sameImportedRecord(existing, metadata, sourceRecord)) report.skipped.push({ store, id: envelope.id, reason: "already-imported" });
    else report.conflicts.push({ store, id: envelope.id, reason: "target-id-already-used" });
    return;
  }
  try {
    await add(database, store, envelope);
    report.imported[store]++;
  } catch {
    const raced = await get(database, store, envelope.id);
    if (raced && sameImportedRecord(raced, metadata, sourceRecord)) {
      report.skipped.push({ store, id: envelope.id, reason: "already-imported" });
    } else {
      report.conflicts.push({ store, id: envelope.id, reason: "insert-conflict" });
    }
  }
}

export async function importIcareBrowserV1({
  legacyDatabase,
  productDatabase,
  productId,
  legacyDatabaseName = "icare-browser"
} = {}) {
  if (!legacyDatabase || !productDatabase) throw new TypeError("Les bases source et destination sont requises.");
  if (legacyDatabase.version !== 1) throw new Error("Seule la version 1 de la base ICARE est prise en charge.");
  if (productDatabase.name !== productDatabaseNameFor(productId)) {
    throw new Error("La base de destination ne correspond pas au produit déclaré.");
  }
  for (const store of ["projects", "turns", "settings"]) {
    if (!legacyDatabase.objectStoreNames.contains(store)) throw new Error("Magasin historique absent : " + store);
  }

  const report = {
    imported: { projects: 0, messages: 0, artifacts: 0, experiments: 0, settings: 0 },
    skipped: [],
    conflicts: [],
    warnings: [],
    credentials: { migrated: [], skipped: [], error: null }
  };
  const [projects, turns, settings] = await Promise.all([
    readAllFromStore(legacyDatabase, "projects"),
    readAllFromStore(legacyDatabase, "turns"),
    readAllFromStore(legacyDatabase, "settings")
  ]);

  for (const project of projects) {
    const metadata = sourceMetadata(legacyDatabaseName, "projects", project?.id);
    await addLegacyEnvelope(productDatabase, "projects", {
      id: project?.id,
      productId,
      legacySource: metadata,
      legacyRecord: project
    }, metadata, project, report);
  }

  for (const turn of turns) {
    const metadata = sourceMetadata(legacyDatabaseName, "turns", turn?.id);
    if (!turn?.projectId) report.warnings.push({ store: "turns", id: turn?.id ?? null, reason: "missing-project-id" });
    await addLegacyEnvelope(productDatabase, "messages", {
      id: turn?.id,
      projectId: turn?.projectId ?? null,
      productId,
      legacySource: metadata,
      legacyRecord: turn
    }, metadata, turn, report);
  }

  for (const setting of settings) {
    const id = setting?.id;
    if (LEGACY_CREDENTIAL_KEYS.has(id)) continue;
    if (typeof id !== "string" || !id) {
      report.conflicts.push({ store: "settings", id: null, reason: "missing-id" });
      continue;
    }
    const metadata = sourceMetadata(legacyDatabaseName, "settings", id);
    if (id.startsWith("workspace:")) {
      const projectIdFromKey = id.slice("workspace:".length);
      await addLegacyEnvelope(productDatabase, "artifacts", {
        id: "legacy-workspace:" + projectIdFromKey,
        projectId: projectIdFromKey,
        productId,
        kind: "legacy-workspace",
        legacySource: metadata,
        legacyRecord: setting
      }, metadata, setting, report);
    } else if (id.startsWith("experiments:")) {
      const projectIdFromKey = id.slice("experiments:".length);
      await addLegacyEnvelope(productDatabase, "experiments", {
        id: "legacy-experiments:" + projectIdFromKey,
        projectId: projectIdFromKey,
        productId,
        kind: "legacy-experiments",
        legacySource: metadata,
        legacyRecord: setting
      }, metadata, setting, report);
    } else {
      await addLegacyEnvelope(productDatabase, "settings", {
        id,
        productId,
        legacySource: metadata,
        legacyRecord: setting
      }, metadata, setting, report);
    }
  }

  try {
    report.credentials = await migrateLegacyCredentialVault(legacyDatabase, productDatabase);
  } catch (error) {
    report.credentials.error = error.message;
  }
  return report;
}

function productDatabaseNameFor(productId) {
  return productDatabaseName(productId);
}
