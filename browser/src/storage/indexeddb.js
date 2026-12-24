export const DATABASE_NAME = "paillasse-browser";
export const DATABASE_VERSION = 2;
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
  await writeTransaction(db, ["projects", "turns", "settings", "operations"], transaction => {
    transaction.objectStore("projects").delete([productId, projectId]);
    for (const storeName of ["turns", "settings", "operations"]) {
      const store = transaction.objectStore(storeName);
      const cursorRequest = store.index("byProductProject").openKeyCursor([productId, projectId]);
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
    }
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
