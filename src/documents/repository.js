import { add, get, getAllByIndex, remove } from "../storage/indexeddb.js";
import { assertBlockDocument, createBlockDocument } from "./block-model.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const now = () => new Date().toISOString();

function validatePersonalRecord(record, expectedId) {
  if (!isRecord(record) || record.id !== expectedId ||
      record.scope !== "personal" || record.visibility !== "private" ||
      record.projectId !== null || !Number.isSafeInteger(record.revision) || record.revision < 0) {
    throw new Error("Le document personnel enregistré est invalide ; il est conservé sans être écrasé.");
  }
  assertBlockDocument(record.document);
  if (record.document.id !== record.id) {
    throw new Error("L'identité du document enregistré ne correspond pas à sa clé ; aucune correction automatique.");
  }
  if (record.document.revision !== record.revision) {
    throw new Error("La révision du contenu ne correspond pas à la révision persistée ; aucune correction automatique.");
  }
  return record;
}

export async function createPersonalBlockDocument(database, { id, title = "Nouveau document", blocks = [] } = {}) {
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base pAIllasse ouverte est requise.");
  const document = createBlockDocument({ id, title, blocks });
  const timestamp = now();
  const record = {
    id: document.id,
    scope: "personal",
    visibility: "private",
    projectId: null,
    revision: 0,
    document,
    createdAt: timestamp,
    updatedAt: timestamp
  };
  await add(database, "documents", record);
  return { document, revision: 0, updatedAt: timestamp };
}

export async function listPersonalBlockDocuments(database) {
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base pAIllasse ouverte est requise.");
  const records = await getAllByIndex(database, "documents", "scope", "personal");
  return records.map(record => {
    const valid = validatePersonalRecord(record, record?.id);
    return {
      id: valid.id,
      title: valid.document.title,
      revision: valid.revision,
      updatedAt: valid.updatedAt
    };
  }).sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

export async function loadPersonalBlockDocument(database, id) {
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base pAIllasse ouverte est requise.");
  if (typeof id !== "string" || !id.trim()) throw new TypeError("Identifiant de document requis.");
  const record = await get(database, "documents", id);
  if (!record) return null;
  const valid = validatePersonalRecord(record, id);
  return {
    document: valid.document,
    revision: valid.revision,
    updatedAt: valid.updatedAt
  };
}

/**
 * Optimistic, single-transaction save. A stale tab cannot overwrite a newer local version.
 */
export async function savePersonalBlockDocument(database, document, { expectedRevision } = {}) {
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base pAIllasse ouverte est requise.");
  assertBlockDocument(document);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new TypeError("La révision persistée attendue est requise.");
  }

  return new Promise((resolve, reject) => {
    const transaction = database.transaction("documents", "readwrite");
    const store = transaction.objectStore("documents");
    const request = store.get(document.id);
    let result = null;
    let failure = null;

    request.onsuccess = () => {
      try {
        if (!request.result) throw new Error("Ce document n'existe plus dans le stockage local.");
        const existing = validatePersonalRecord(request.result, document.id);
        if (existing.revision !== expectedRevision) {
          throw new Error("Le document a été modifié dans un autre onglet ; rechargez-le avant d'enregistrer.");
        }
        const revision = existing.revision + 1;
        const timestamp = now();
        const nextDocument = { ...document, revision };
        assertBlockDocument(nextDocument);
        const nextRecord = {
          ...existing,
          document: nextDocument,
          revision,
          updatedAt: timestamp
        };
        store.put(nextRecord);
        result = { document: nextDocument, revision, updatedAt: timestamp };
      } catch (error) {
        failure = error;
        try { transaction.abort(); } catch {}
      }
    };
    request.onerror = () => {
      failure = request.error || new Error("Lecture du document impossible.");
      try { transaction.abort(); } catch {}
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure || transaction.error || new Error("Enregistrement documentaire interrompu."));
    transaction.onerror = () => {
      if (!failure) failure = transaction.error || new Error("Échec de la transaction documentaire.");
    };
  });
}

export async function deletePersonalBlockDocument(database, id) {
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base pAIllasse ouverte est requise.");
  if (typeof id !== "string" || !id.trim()) throw new TypeError("Identifiant de document requis.");
  const record = await get(database, "documents", id);
  if (!record) return false;
  validatePersonalRecord(record, id);
  await remove(database, "documents", id);
  return true;
}
