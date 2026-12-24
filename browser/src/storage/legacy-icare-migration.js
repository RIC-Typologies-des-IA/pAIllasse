import {
  getMigrationMarker,
  openPaillasseDatabase
} from "./indexeddb.js";

export const ICARE_PRODUCT_ID = "org.ric.assistant-icare";
export const LEGACY_DATABASE_NAME = "icare-browser";
export const LEGACY_DATABASE_VERSION = 1;
export const LEGACY_LOCAL_THEME_KEY = "icare-theme";
export const LEGACY_LOCAL_NAVIGATION_KEY = "icare-navigation-state-v1";

const LEGACY_STORES = ["projects", "turns", "settings"];

function clone(value) {
  return structuredClone(value);
}

function requireRecordId(record, label) {
  if (!record || typeof record !== "object" || typeof record.id !== "string" || !record.id) {
    throw new TypeError("Enregistrement historique invalide dans " + label + ".");
  }
}

function openExistingDatabase(indexedDBImpl, name) {
  return new Promise((resolve, reject) => {
    let wasMissing = false;
    const request = indexedDBImpl.open(name);
    request.onupgradeneeded = () => {
      if (request.oldVersion === 0) {
        wasMissing = true;
        request.transaction?.abort();
      } else {
        request.transaction?.abort();
      }
    };
    request.onsuccess = () => {
      if (wasMissing) {
        request.result.close();
        resolve(null);
        return;
      }
      resolve(request.result);
    };
    request.onerror = () => {
      if (wasMissing || request.error?.name === "AbortError") {
        resolve(null);
        return;
      }
      reject(request.error || new Error("Lecture de la base historique impossible."));
    };
  });
}

function readAll(db, storeName) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Lecture impossible : " + storeName));
    transaction.onabort = () => reject(transaction.error || new Error("Lecture interrompue : " + storeName));
  });
}

function countForProduct(db, storeName, productId) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).index("byProduct").count(productId);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Comptage impossible : " + storeName));
  });
}

function writeBatch(db, storeName, records, marker) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([storeName, "migrationMarkers"], "readwrite");
    const store = transaction.objectStore(storeName);
    try {
      for (const record of records) store.put(record);
      transaction.objectStore("migrationMarkers").put(marker);
    } catch (error) {
      transaction.abort();
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("Migration interrompue : " + storeName));
    transaction.onerror = () => reject(transaction.error || new Error("Échec de migration : " + storeName));
  });
}

function projectIdFromSetting(record) {
  if (typeof record.projectId === "string" && record.projectId) return record.projectId;
  const key = record.id;
  const match = /^(?:workspace|experiments|workflow):(.+)$/.exec(key)
    || /^laboratory:workspace:(.+)$/.exec(key);
  return match?.[1] || null;
}

export function mapLegacyProject(record, productId = ICARE_PRODUCT_ID, sourceName = LEGACY_DATABASE_NAME) {
  requireRecordId(record, "projects");
  if (typeof record.name !== "string" || !record.name) throw new TypeError("Projet ICARE sans nom : " + record.id);
  return {
    productId,
    id: record.id,
    schemaVersion: 1,
    title: record.name,
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || record.createdAt || null,
    payload: clone(record),
    source: { database: sourceName, store: "projects", key: record.id }
  };
}

export function mapLegacyTurn(record, productId = ICARE_PRODUCT_ID, sourceName = LEGACY_DATABASE_NAME) {
  requireRecordId(record, "turns");
  if (typeof record.projectId !== "string" || !record.projectId) {
    throw new TypeError("Tour ICARE sans projet : " + record.id);
  }
  return {
    productId,
    id: record.id,
    projectId: record.projectId,
    schemaVersion: 1,
    createdAt: record.createdAt || null,
    kind: "conversation-turn",
    payload: clone(record),
    source: { database: sourceName, store: "turns", key: record.id }
  };
}

export function mapLegacySetting(record, productId = ICARE_PRODUCT_ID, sourceName = LEGACY_DATABASE_NAME) {
  requireRecordId(record, "settings");
  return {
    productId,
    key: record.id,
    projectId: projectIdFromSetting(record),
    schemaVersion: 1,
    value: clone(record),
    source: { database: sourceName, store: "settings", key: record.id }
  };
}

export function copyLegacyLocalPreferences(storage, productId = ICARE_PRODUCT_ID) {
  if (!storage?.getItem || !storage?.setItem) return { themeCopied: false, navigationCopied: false };
  let themeCopied = false;
  let navigationCopied = false;
  try {
    const theme = storage.getItem(LEGACY_LOCAL_THEME_KEY);
    const themeKey = "paillasse:theme:" + productId;
    if ((theme === "light" || theme === "dark") && storage.getItem(themeKey) === null) {
      storage.setItem(themeKey, theme);
      themeCopied = true;
    }
  } catch {
    // Le stockage local peut être indisponible ou interdit par le navigateur.
  }
  try {
    const raw = storage.getItem(LEGACY_LOCAL_NAVIGATION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const navigationKey = "paillasse:navigation:" + productId;
        if (storage.getItem(navigationKey) === null) {
          storage.setItem(navigationKey, JSON.stringify(parsed));
          navigationCopied = true;
        }
      }
    }
  } catch {
    // Une préférence locale invalide ne doit pas bloquer la reprise des données IndexedDB.
  }
  return { themeCopied, navigationCopied };
}

export async function migrateLegacyIcareDatabase({
  indexedDBImpl = globalThis.indexedDB,
  sourceName = LEGACY_DATABASE_NAME,
  targetName,
  targetDb,
  productId = ICARE_PRODUCT_ID
} = {}) {
  if (!indexedDBImpl?.open) throw new Error("IndexedDB est indisponible dans ce navigateur.");
  const destination = targetDb || await openPaillasseDatabase({ indexedDBImpl, name: targetName });
  const source = await openExistingDatabase(indexedDBImpl, sourceName);
  if (!source) return { status: "not-found", productId, counts: {}, db: destination };

  const counts = {};
  let migratedAnyStore = false;
  const sourceVersion = source.version;
  try {
    if (sourceVersion !== LEGACY_DATABASE_VERSION) {
      throw new Error("Version de base ICARE non prise en charge : " + sourceVersion + ". Version attendue : " + LEGACY_DATABASE_VERSION + ".");
    }
    const pendingStores = [];
    for (const storeName of LEGACY_STORES) {
      if (!source.objectStoreNames.contains(storeName)) {
        throw new Error("La base historique ne contient pas le magasin attendu : " + storeName);
      }
      const markerId = sourceName + ":v" + sourceVersion + ":" + storeName;
      if (await getMigrationMarker(destination, markerId)) {
        counts[storeName] = 0;
        continue;
      }
      const existingCount = await countForProduct(destination, storeName, productId);
      if (existingCount > 0) {
        throw new Error("Migration interrompue sans marqueur : des données pAIllasse existent déjà pour " + productId + " dans " + storeName + ".");
      }
      pendingStores.push({ storeName, markerId });
    }

    for (const { storeName, markerId } of pendingStores) {
      const legacyRecords = await readAll(source, storeName);
      const mapper = storeName === "projects"
        ? mapLegacyProject
        : storeName === "turns"
          ? mapLegacyTurn
          : mapLegacySetting;
      const records = legacyRecords.map(record => mapper(record, productId, sourceName));
      const marker = {
        id: markerId,
        productId,
        sourceName,
        sourceVersion,
        store: storeName,
        recordCount: records.length,
        completedAt: new Date().toISOString()
      };
      await writeBatch(destination, storeName, records, marker);
      counts[storeName] = records.length;
      migratedAnyStore = true;
    }
  } finally {
    source.close();
  }

  return {
    status: migratedAnyStore ? "migrated" : "already-migrated",
    productId,
    sourceName,
    sourceVersion,
    counts,
    db: destination
  };
}
