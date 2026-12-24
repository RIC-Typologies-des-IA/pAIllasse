const PRODUCT_ID_PATTERN = /^[a-z0-9][a-z0-9.-]*$/;
const DATABASE_PREFIX = "paillasse-";
const DATABASE_VERSION = 3;

const STORE_DEFINITIONS = Object.freeze({
  projects: { keyPath: "id", indexes: {} },
  documents: { keyPath: "id", indexes: { scope: "scope", projectId: "projectId", ownerId: "ownerId", updatedAt: "updatedAt" } },
  conversations: { keyPath: "id", indexes: { scope: "scope", projectId: "projectId", ownerId: "ownerId", updatedAt: "updatedAt" } },
  messages: { keyPath: "id", indexes: { projectId: "projectId", branchId: "branchId", conversationId: "conversationId", createdAt: "createdAt" } },
  artifacts: { keyPath: "id", indexes: { projectId: "projectId", kind: "kind" } },
  experiments: { keyPath: "id", indexes: { projectId: "projectId", parentId: "parentId", branchId: "branchId" } },
  operations: { keyPath: "opId", indexes: { projectId: "projectId", createdAt: "createdAt" } },
  settings: { keyPath: "id", indexes: { projectId: "projectId" } },
  blobs: { keyPath: "id", indexes: { projectId: "projectId" } }
});

export function productDatabaseName(productId) {
  if (typeof productId !== "string" || !PRODUCT_ID_PATTERN.test(productId)) {
    throw new TypeError("Identifiant produit invalide pour le stockage.");
  }
  return DATABASE_PREFIX + productId;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Échec d'une requête IndexedDB."));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("Transaction IndexedDB interrompue."));
    transaction.onerror = () => reject(transaction.error || new Error("Échec d'une transaction IndexedDB."));
  });
}

export function openProductDatabase({ productId, indexedDBImpl = globalThis.indexedDB } = {}) {
  const name = productDatabaseName(productId);
  if (!indexedDBImpl || typeof indexedDBImpl.open !== "function") {
    return Promise.reject(new Error("IndexedDB n'est pas disponible dans cet environnement."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDBImpl.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const [storeName, definition] of Object.entries(STORE_DEFINITIONS)) {
        const store = database.objectStoreNames.contains(storeName)
          ? request.transaction.objectStore(storeName)
          : database.createObjectStore(storeName, { keyPath: definition.keyPath });
        for (const [indexName, path] of Object.entries(definition.indexes)) {
          if (!store.indexNames.contains(indexName)) store.createIndex(indexName, path, { unique: false });
        }
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("Impossible d'ouvrir la base produit."));
    request.onblocked = () => reject(new Error("Ouverture de la base produit bloquée par un autre onglet."));
  });
}

async function runRequest(database, storeName, mode, makeRequest) {
  if (!Object.hasOwn(STORE_DEFINITIONS, storeName)) throw new TypeError("Magasin de données inconnu : " + storeName);
  const transaction = database.transaction(storeName, mode);
  const done = transactionDone(transaction);
  try {
    const result = await requestResult(makeRequest(transaction.objectStore(storeName)));
    await done;
    return result;
  } catch (error) {
    await done.catch(() => {});
    throw error;
  }
}

export const get = (database, storeName, key) =>
  runRequest(database, storeName, "readonly", store => store.get(key));

export const getAll = (database, storeName) =>
  runRequest(database, storeName, "readonly", store => store.getAll());

export const getAllByIndex = (database, storeName, indexName, query) =>
  runRequest(database, storeName, "readonly", store => {
    if (!store.indexNames.contains(indexName)) throw new TypeError("Index inconnu : " + storeName + "." + indexName);
    return store.index(indexName).getAll(query);
  });

export const add = (database, storeName, value) =>
  runRequest(database, storeName, "readwrite", store => store.add(value));

export const put = (database, storeName, value) =>
  runRequest(database, storeName, "readwrite", store => store.put(value));

export const remove = (database, storeName, key) =>
  runRequest(database, storeName, "readwrite", store => store.delete(key));

export function closeProductDatabase(database) {
  database?.close?.();
}


export async function openExistingDatabaseReadOnly({ name, indexedDBImpl = globalThis.indexedDB } = {}) {
  if (typeof name !== "string" || !name.trim()) throw new TypeError("Nom de base historique requis.");
  if (!indexedDBImpl || typeof indexedDBImpl.open !== "function" || typeof indexedDBImpl.databases !== "function") {
    throw new Error("Ce navigateur ne permet pas de vérifier sûrement l'existence d'une base IndexedDB.");
  }
  const knownDatabases = await indexedDBImpl.databases();
  if (!knownDatabases.some(database => database.name === name)) return null;

  const database = await new Promise((resolve, reject) => {
    const request = indexedDBImpl.open(name);
    let unexpectedlyCreated = false;
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) {
        unexpectedlyCreated = true;
        request.transaction.abort();
      }
    };
    request.onsuccess = () => {
      if (unexpectedlyCreated) {
        request.result.close();
        reject(new Error("La base historique a disparu pendant son ouverture ; aucune base vide n'a été conservée."));
        return;
      }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error("Impossible d'ouvrir la base historique."));
    request.onblocked = () => reject(new Error("Ouverture de la base historique bloquée par un autre onglet."));
  });

  // Expose only read operations so product-specific importers cannot mutate the source.
  return Object.freeze({
    name: database.name,
    version: database.version,
    hasStore: storeName => database.objectStoreNames.contains(storeName),
    get: (storeName, key) => readFromStore(database, storeName, key),
    getAll: storeName => readAllFromStore(database, storeName),
    close: () => database.close()
  });
}

export async function readAllFromStore(database, storeName) {
  if (!database?.objectStoreNames?.contains(storeName)) throw new TypeError("Magasin historique absent : " + storeName);
  const transaction = database.transaction(storeName, "readonly");
  const done = transactionDone(transaction);
  try {
    const records = await requestResult(transaction.objectStore(storeName).getAll());
    await done;
    return records;
  } catch (error) {
    await done.catch(() => {});
    throw error;
  }
}


export async function readFromStore(database, storeName, key) {
  if (!database?.objectStoreNames?.contains(storeName)) throw new TypeError("Magasin historique absent : " + storeName);
  const transaction = database.transaction(storeName, "readonly");
  const done = transactionDone(transaction);
  try {
    const record = await requestResult(transaction.objectStore(storeName).get(key));
    await done;
    return record;
  } catch (error) {
    await done.catch(() => {});
    throw error;
  }
}
