export const DATABASE_NAME = "paillasse-browser";
export const DATABASE_VERSION = 4;
export const STORAGE_SCHEMA_VERSION = 1;

function requireId(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " doit être une chaîne non vide.");
}

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Échec d'une requête IndexedDB."));
  });
}

function writeTransaction(db, stores, write) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, "readwrite");
    let result;
    try {
      result = write(transaction);
    } catch (error) {
      transaction.abort();
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || new Error("Transaction IndexedDB interrompue."));
    transaction.onerror = () => reject(transaction.error || new Error("Échec d'une transaction IndexedDB."));
  });
}

export function openPaillasseDatabase({
  indexedDBImpl = globalThis.indexedDB,
  name = DATABASE_NAME
} = {}) {
  if (!indexedDBImpl?.open) return Promise.reject(new Error("IndexedDB est indisponible dans ce navigateur."));
  return new Promise((resolve, reject) => {
    const request = indexedDBImpl.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("projects")) {
        const projects = db.createObjectStore("projects", { keyPath: ["productId", "id"] });
        projects.createIndex("byProduct", "productId");
      }
      if (!db.objectStoreNames.contains("turns")) {
        const turns = db.createObjectStore("turns", { keyPath: ["productId", "id"] });
        turns.createIndex("byProduct", "productId");
        turns.createIndex("byProductProject", ["productId", "projectId"]);
      }
      if (!db.objectStoreNames.contains("settings")) {
        const settings = db.createObjectStore("settings", { keyPath: ["productId", "key"] });
        settings.createIndex("byProduct", "productId");
        settings.createIndex("byProductProject", ["productId", "projectId"]);
      }
      if (!db.objectStoreNames.contains("operations")) {
        const operations = db.createObjectStore("operations", { keyPath: ["productId", "opId"] });
        operations.createIndex("byProduct", "productId");
        operations.createIndex("byProductProject", ["productId", "projectId"]);
        operations.createIndex("byProductType", ["productId", "type"]);
      }
      if (!db.objectStoreNames.contains("conversations")) {
        const conversations = db.createObjectStore("conversations", { keyPath: ["productId", "id"] });
        conversations.createIndex("byProduct", "productId");
        conversations.createIndex("byProductProject", ["productId", "projectId"]);
        conversations.createIndex("byProductScope", ["productId", "scope"]);
      }
      if (!db.objectStoreNames.contains("messages")) {
        const messages = db.createObjectStore("messages", { keyPath: ["productId", "id"] });
        messages.createIndex("byProductConversation", ["productId", "conversationId"]);
        messages.createIndex("byProductCreatedAt", ["productId", "createdAt"]);
      }
      if (!db.objectStoreNames.contains("documents")) {
        const documents = db.createObjectStore("documents", { keyPath: ["productId", "id"] });
        documents.createIndex("byProduct", "productId");
        documents.createIndex("byProductProject", ["productId", "projectId"]);
        documents.createIndex("byProductScope", ["productId", "scope"]);
        documents.createIndex("byProductOwner", ["productId", "ownerId"]);
        documents.createIndex("byProductUpdatedAt", ["productId", "updatedAt"]);
      }
      if (!db.objectStoreNames.contains("migrationMarkers")) {
        db.createObjectStore("migrationMarkers", { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error("Ouverture de la base pAIllasse impossible."));
    request.onblocked = () => reject(new Error("La mise à niveau du stockage pAIllasse est bloquée par un autre onglet."));
  });
}

export async function getProject(db, productId, id) {
  requireId(productId, "productId");
  requireId(id, "projectId");
  return requestValue(db.transaction("projects", "readonly").objectStore("projects").get([productId, id]));
}

export async function listProjects(db, productId) {
  requireId(productId, "productId");
  const projects = await requestValue(db.transaction("projects", "readonly").objectStore("projects").index("byProduct").getAll(productId));
  return projects.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}

export async function putProject(db, productId, project) {
  requireId(productId, "productId");
  requireId(project?.id, "project.id");
  const record = { ...project, productId, schemaVersion: project.schemaVersion || STORAGE_SCHEMA_VERSION };
  await writeTransaction(db, "projects", transaction => transaction.objectStore("projects").put(record));
  return record;
}

export async function getTurn(db, productId, id) {
  requireId(productId, "productId");
  requireId(id, "turn.id");
  return requestValue(db.transaction("turns", "readonly").objectStore("turns").get([productId, id]));
}

export async function listTurns(db, productId, projectId) {
  requireId(productId, "productId");
  requireId(projectId, "projectId");
  const turns = await requestValue(
    db.transaction("turns", "readonly").objectStore("turns").index("byProductProject").getAll([productId, projectId])
  );
  return turns.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
}

export async function putTurn(db, productId, turn) {
  requireId(productId, "productId");
  requireId(turn?.id, "turn.id");
  requireId(turn?.projectId, "turn.projectId");
  const record = { ...turn, productId, schemaVersion: turn.schemaVersion || STORAGE_SCHEMA_VERSION };
  await writeTransaction(db, "turns", transaction => transaction.objectStore("turns").put(record));
  return record;
}

export async function getSettingRecord(db, productId, key) {
  requireId(productId, "productId");
  requireId(key, "setting key");
  return requestValue(db.transaction("settings", "readonly").objectStore("settings").get([productId, key]));
}

export async function getSetting(db, productId, key) {
  const record = await getSettingRecord(db, productId, key);
  return record?.value ?? null;
}

export async function listSettings(db, productId) {
  requireId(productId, "productId");
  return requestValue(db.transaction("settings", "readonly").objectStore("settings").index("byProduct").getAll(productId));
}

export async function putSetting(db, productId, key, value, { projectId = null } = {}) {
  requireId(productId, "productId");
  requireId(key, "setting key");
  if (projectId !== null) requireId(projectId, "projectId");
  const record = {
    productId,
    key,
    projectId,
    value,
    schemaVersion: STORAGE_SCHEMA_VERSION,
    updatedAt: new Date().toISOString()
  };
  await writeTransaction(db, "settings", transaction => transaction.objectStore("settings").put(record));
  return record;
}

export async function deleteProject(db, productId, projectId) {
  requireId(productId, "productId");
  requireId(projectId, "projectId");
  await writeTransaction(db, ["projects", "turns", "settings", "operations", "conversations", "messages", "documents"], transaction => {
    transaction.objectStore("projects").delete([productId, projectId]);
    for (const storeName of ["turns", "settings", "operations", "documents"]) {
      const store = transaction.objectStore(storeName);
      const cursorRequest = store.index("byProductProject").openKeyCursor([productId, projectId]);
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
    }
    const conversations = transaction.objectStore("conversations");
    const messages = transaction.objectStore("messages");
    const conversationCursor = conversations.index("byProductProject").openCursor([productId, projectId]);
    conversationCursor.onsuccess = () => {
      const cursor = conversationCursor.result;
      if (!cursor) return;
      const conversationId = cursor.value.id;
      const messageCursor = messages.index("byProductConversation").openKeyCursor([productId, conversationId]);
      messageCursor.onsuccess = () => {
        const message = messageCursor.result;
        if (!message) return;
        messages.delete(message.primaryKey);
        message.continue();
      };
      conversations.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

export async function getMigrationMarker(db, id) {
  requireId(id, "migration marker id");
  return requestValue(db.transaction("migrationMarkers", "readonly").objectStore("migrationMarkers").get(id));
}

export async function addSetting(db, productId, key, value, { projectId = null } = {}) {
  requireId(productId, "productId");
  requireId(key, "setting key");
  if (projectId !== null) requireId(projectId, "projectId");
  const record = { productId, key, projectId, value, schemaVersion: STORAGE_SCHEMA_VERSION, updatedAt: new Date().toISOString() };
  await writeTransaction(db, "settings", transaction => transaction.objectStore("settings").add(record));
  return record;
}


/**
 * Atomically reads, transforms, and writes one setting record.
 * The updater must be synchronous and side-effect free. IndexedDB serializes
 * readwrite transactions on this store across tabs, preventing lost updates.
 */
export async function updateSetting(db, productId, key, updater, { projectId = null } = {}) {
  requireId(productId, "productId");
  requireId(key, "setting key");
  if (projectId !== null) requireId(projectId, "projectId");
  if (typeof updater !== "function") throw new TypeError("A synchronous setting updater is required.");
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("settings", "readwrite");
    const store = transaction.objectStore("settings");
    const request = store.get([productId, key]);
    let record = null;
    let failure = null;
    request.onsuccess = () => {
      try {
        const currentValue = request.result?.value ?? null;
        const nextValue = updater(currentValue);
        if (nextValue === undefined) throw new TypeError("The setting updater must return a value.");
        record = {
          productId,
          key,
          projectId,
          value: nextValue,
          schemaVersion: STORAGE_SCHEMA_VERSION,
          updatedAt: new Date().toISOString()
        };
        store.put(record);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    request.onerror = () => {
      failure = request.error || new Error("Unable to read setting for atomic update.");
      transaction.abort();
    };
    transaction.oncomplete = () => resolve(record);
    transaction.onabort = () => reject(failure || transaction.error || new Error("Atomic setting update aborted."));
    transaction.onerror = () => reject(failure || transaction.error || new Error("Atomic setting update failed."));
  });
}

export async function deleteSetting(db, productId, key) {
  requireId(productId, "productId");
  requireId(key, "setting key");
  await writeTransaction(db, "settings", transaction => transaction.objectStore("settings").delete([productId, key]));
}

export async function addOperation(db, productId, operation) {
  requireId(productId, "productId");
  requireId(operation?.opId, "operation.opId");
  requireId(operation?.projectId, "operation.projectId");
  const record = { ...operation, productId };
  await writeTransaction(db, "operations", transaction => transaction.objectStore("operations").add(record));
  return record;
}

export async function getOperation(db, productId, opId) {
  requireId(productId, "productId");
  requireId(opId, "operation.opId");
  return requestValue(db.transaction("operations", "readonly").objectStore("operations").get([productId, opId]));
}

export async function listOperations(db, productId, projectId) {
  requireId(productId, "productId");
  requireId(projectId, "projectId");
  return requestValue(db.transaction("operations", "readonly").objectStore("operations")
    .index("byProductProject").getAll([productId, projectId]));
}

export async function getConversation(db, productId, id) {
  requireId(productId, "productId");
  requireId(id, "conversation.id");
  return requestValue(db.transaction("conversations", "readonly").objectStore("conversations").get([productId, id]));
}

export async function listConversations(db, productId) {
  requireId(productId, "productId");
  const records = await requestValue(db.transaction("conversations", "readonly")
    .objectStore("conversations").index("byProduct").getAll(productId));
  return records.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}

export async function addConversation(db, productId, conversation) {
  requireId(productId, "productId");
  requireId(conversation?.id, "conversation.id");
  const record = { ...conversation, productId };
  await writeTransaction(db, "conversations", transaction => transaction.objectStore("conversations").add(record));
  return record;
}

export async function putConversation(db, productId, conversation) {
  requireId(productId, "productId");
  requireId(conversation?.id, "conversation.id");
  const record = { ...conversation, productId };
  await writeTransaction(db, "conversations", transaction => transaction.objectStore("conversations").put(record));
  return record;
}

export async function deleteConversation(db, productId, conversationId) {
  requireId(productId, "productId");
  requireId(conversationId, "conversationId");
  await writeTransaction(db, ["conversations", "messages"], transaction => {
    transaction.objectStore("conversations").delete([productId, conversationId]);
    const messages = transaction.objectStore("messages");
    const cursorRequest = messages.index("byProductConversation").openKeyCursor([productId, conversationId]);
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      messages.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

export async function addConversationMessage(db, productId, message) {
  requireId(productId, "productId");
  requireId(message?.id, "message.id");
  requireId(message?.conversationId, "message.conversationId");
  const record = { ...message, productId };
  await writeTransaction(db, "messages", transaction => transaction.objectStore("messages").add(record));
  return record;
}

export async function putConversationMessage(db, productId, message) {
  requireId(productId, "productId");
  requireId(message?.id, "message.id");
  requireId(message?.conversationId, "message.conversationId");
  const record = { ...message, productId };
  await writeTransaction(db, "messages", transaction => transaction.objectStore("messages").put(record));
  return record;
}

export async function listConversationMessages(db, productId, conversationId) {
  requireId(productId, "productId");
  requireId(conversationId, "conversationId");
  const records = await requestValue(db.transaction("messages", "readonly")
    .objectStore("messages").index("byProductConversation").getAll([productId, conversationId]));
  return records.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
}

export async function commitConversationMessage(db, productId, conversation, message) {
  requireId(productId, "productId");
  requireId(conversation?.id, "conversation.id");
  requireId(message?.id, "message.id");
  requireId(message?.conversationId, "message.conversationId");
  if (message.conversationId !== conversation.id) throw new Error("Le message ne correspond pas à la conversation.");
  const conversationRecord = { ...conversation, productId };
  const messageRecord = { ...message, productId };
  await writeTransaction(db, ["conversations", "messages"], transaction => {
    transaction.objectStore("messages").add(messageRecord);
    transaction.objectStore("conversations").put(conversationRecord);
  });
  return { conversation: conversationRecord, message: messageRecord };
}

export async function getDocument(db, productId, id) {
  requireId(productId, "productId");
  requireId(id, "document.id");
  return requestValue(db.transaction("documents", "readonly").objectStore("documents").get([productId, id]));
}

export async function listDocuments(db, productId) {
  requireId(productId, "productId");
  return requestValue(db.transaction("documents", "readonly").objectStore("documents").index("byProduct").getAll(productId));
}

export async function addDocument(db, productId, document) {
  requireId(productId, "productId");
  requireId(document?.id, "document.id");
  const record = { ...document, productId };
  await writeTransaction(db, "documents", transaction => transaction.objectStore("documents").add(record));
  return record;
}

export async function putDocument(db, productId, document) {
  requireId(productId, "productId");
  requireId(document?.id, "document.id");
  const record = { ...document, productId };
  await writeTransaction(db, "documents", transaction => transaction.objectStore("documents").put(record));
  return record;
}

export async function deleteDocument(db, productId, id) {
  requireId(productId, "productId");
  requireId(id, "document.id");
  await writeTransaction(db, "documents", transaction => transaction.objectStore("documents").delete([productId, id]));
}

const IMPORTABLE_STORES = new Set([
  "projects", "turns", "settings", "operations", "conversations", "messages", "documents"
]);
const PRODUCT_COUNTABLE_STORES = new Set([
  "projects", "turns", "settings", "operations", "conversations", "documents"
]);

/**
 * Open an existing database without creating it or exposing write operations.
 * A missing database returns null.
 */
export function openExistingDatabaseReadOnly({
  indexedDBImpl = globalThis.indexedDB,
  name
} = {}) {
  requireId(name, "database name");
  if (!indexedDBImpl?.open) return Promise.reject(new Error("IndexedDB est indisponible dans ce navigateur."));
  return new Promise((resolve, reject) => {
    let missing = false;
    const request = indexedDBImpl.open(name);
    request.onupgradeneeded = () => {
      missing = request.oldVersion === 0;
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      if (missing) {
        request.result.close();
        resolve(null);
        return;
      }
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(Object.freeze({
        name: db.name,
        version: db.version,
        hasStore: storeName => db.objectStoreNames.contains(storeName),
        get: (storeName, key) => {
          if (!db.objectStoreNames.contains(storeName)) return Promise.reject(new Error("Magasin historique absent : " + storeName));
          return requestValue(db.transaction(storeName, "readonly").objectStore(storeName).get(key));
        },
        getAll: storeName => {
          if (!db.objectStoreNames.contains(storeName)) return Promise.reject(new Error("Magasin historique absent : " + storeName));
          return requestValue(db.transaction(storeName, "readonly").objectStore(storeName).getAll());
        },
        close: () => db.close()
      }));
    };
    request.onerror = () => {
      if (missing || request.error?.name === "AbortError") {
        resolve(null);
        return;
      }
      reject(request.error || new Error("Ouverture de la base historique impossible."));
    };
    request.onblocked = () => reject(new Error("L'ouverture en lecture seule de la base historique est bloquée."));
  });
}

/**
 * Atomically append one product-owned import batch and its idempotency marker.
 * Mapping and conflict policy remain in the product adapter.
 */
export async function commitProductImportBatch(db, { productId, storeName, records, marker } = {}) {
  requireId(productId, "productId");
  if (!IMPORTABLE_STORES.has(storeName)) throw new Error("Magasin d'import non autorisé : " + storeName);
  if (!Array.isArray(records)) throw new TypeError("records doit être un tableau.");
  if (!marker || typeof marker.id !== "string" || !marker.id || marker.productId !== productId) {
    throw new TypeError("Le marqueur d'import doit porter un identifiant et le productId attendu.");
  }
  for (const [index, record] of records.entries()) {
    if (!record || record.productId !== productId) {
      throw new TypeError("Enregistrement d'import hors du produit attendu à l'index " + index + ".");
    }
  }
  return writeTransaction(db, [storeName, "migrationMarkers"], transaction => {
    const store = transaction.objectStore(storeName);
    for (const record of records) store.add(record);
    transaction.objectStore("migrationMarkers").add(marker);
  });
}

export async function countProductRecords(db, storeName, productId) {
  requireId(productId, "productId");
  if (!PRODUCT_COUNTABLE_STORES.has(storeName)) throw new Error("Magasin non indexé par produit pour le comptage : " + storeName);
  const store = db.transaction(storeName, "readonly").objectStore(storeName);
  if (!store.indexNames.contains("byProduct")) throw new Error("Index byProduct absent dans " + storeName);
  return requestValue(store.index("byProduct").count(productId));
}
