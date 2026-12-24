import { addDocument, getDocument, listDocuments } from "../storage/indexeddb.js";
import { assertBlockDocument, createBlockDocument } from "./block-model.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const now = () => new Date().toISOString();

function validatePersonalRecord(record, productId, ownerId, expectedId) {
  if (!isRecord(record) || record.productId !== productId || record.id !== expectedId ||
      record.ownerId !== ownerId || record.scope !== "personal" ||
      record.visibility !== "private" || record.projectId !== null ||
      !Number.isSafeInteger(record.revision) || record.revision < 0) {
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

function requireContext(database, productId, ownerId) {
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base pAIllasse ouverte est requise.");
  if (typeof productId !== "string" || !productId.trim()) throw new TypeError("Identifiant produit requis.");
  if (typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("Identité locale requise.");
}

function transactionResult(transaction, request, onSuccess) {
  return new Promise((resolve, reject) => {
    let result;
    let failure = null;
    request.onsuccess = () => {
      try { result = onSuccess(request.result, transaction); }
      catch (error) {
        failure = error;
        try { transaction.abort(); } catch {}
      }
    };
    request.onerror = () => {
      failure = request.error || new Error("Lecture du document impossible.");
      try { transaction.abort(); } catch {}
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure || transaction.error || new Error("Transaction documentaire interrompue."));
    transaction.onerror = () => {
      if (!failure) failure = transaction.error || new Error("Échec de la transaction documentaire.");
    };
  });
}

export async function createPersonalBlockDocument(database, productId, ownerId, { id, title = "Nouveau document", blocks = [] } = {}) {
  requireContext(database, productId, ownerId);
  const document = createBlockDocument({ id, title, blocks });
  const timestamp = now();
  const record = {
    id: document.id, productId, ownerId, scope: "personal", visibility: "private",
    projectId: null, revision: 0, document, createdAt: timestamp, updatedAt: timestamp
  };
  await addDocument(database, productId, record);
  return { document, revision: 0, updatedAt: timestamp };
}

export async function listPersonalBlockDocuments(database, productId, ownerId) {
  requireContext(database, productId, ownerId);
  const records = await listDocuments(database, productId);
  return records.filter(record => record.scope === "personal" && record.ownerId === ownerId)
    .map(record => {
      const valid = validatePersonalRecord(record, productId, ownerId, record?.id);
      return { id: valid.id, title: valid.document.title, revision: valid.revision, updatedAt: valid.updatedAt };
    })
    .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

export async function loadPersonalBlockDocument(database, productId, ownerId, id) {
  requireContext(database, productId, ownerId);
  if (typeof id !== "string" || !id.trim()) throw new TypeError("Identifiant de document requis.");
  const record = await getDocument(database, productId, id);
  if (!record) return null;
  const valid = validatePersonalRecord(record, productId, ownerId, id);
  return { document: valid.document, revision: valid.revision, updatedAt: valid.updatedAt };
}

/** Optimistic, single-transaction save. A stale tab cannot overwrite a newer local version. */
export async function savePersonalBlockDocument(database, productId, ownerId, document, { expectedRevision } = {}) {
  requireContext(database, productId, ownerId);
  assertBlockDocument(document);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new TypeError("La révision persistée attendue est requise.");
  }
  const transaction = database.transaction("documents", "readwrite");
  const store = transaction.objectStore("documents");
  const request = store.get([productId, document.id]);
  return transactionResult(transaction, request, record => {
    if (!record) throw new Error("Ce document n'existe plus dans le stockage local.");
    const existing = validatePersonalRecord(record, productId, ownerId, document.id);
    if (existing.revision !== expectedRevision) {
      throw new Error("Le document a été modifié dans un autre onglet ; rechargez-le avant d'enregistrer.");
    }
    const revision = existing.revision + 1;
    const timestamp = now();
    const nextDocument = { ...document, revision };
    assertBlockDocument(nextDocument);
    const nextRecord = { ...existing, document: nextDocument, revision, updatedAt: timestamp };
    store.put(nextRecord);
    return { document: nextDocument, revision, updatedAt: timestamp };
  });
}

export async function deletePersonalBlockDocument(database, productId, ownerId, id) {
  requireContext(database, productId, ownerId);
  if (typeof id !== "string" || !id.trim()) throw new TypeError("Identifiant de document requis.");
  const transaction = database.transaction("documents", "readwrite");
  const store = transaction.objectStore("documents");
  const request = store.get([productId, id]);
  return transactionResult(transaction, request, record => {
    if (!record) return false;
    validatePersonalRecord(record, productId, ownerId, id);
    store.delete([productId, id]);
    return true;
  });
}
