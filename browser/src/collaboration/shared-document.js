import * as Y from "yjs";
import { addOperation, listOperations } from "../storage/indexeddb.js";

export const SHARED_UPDATE_TYPE = "yjs.document.update";
export const SHARED_UPDATE_VERSION = 1;
export const MAX_SHARED_UPDATE_BYTES = 8 * 1024 * 1024;

const isNonEmptyString = value => typeof value === "string" && value.trim().length > 0;
const validResourceId = value => typeof value === "string" &&
  /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);

function updateBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError("Une mise à jour collaborative doit être un tableau d'octets.");
}

function createOperationId() {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis pour journaliser une mise à jour collaborative.");
  }
  return globalThis.crypto.randomUUID();
}

/** Open one product-scoped Yjs document and persist each update append-only. */
export async function openSharedDocument({
  database, productId, projectId, resourceId, persistLocally = true,
  onPersistenceError = () => {}
} = {}) {
  if (persistLocally && (!database || typeof database.transaction !== "function")) {
    throw new TypeError("Une base pAIllasse ouverte est requise.");
  }
  if (!isNonEmptyString(productId) || productId.length > 128) {
    throw new TypeError("Un identifiant de produit valide est requis.");
  }
  if (!isNonEmptyString(projectId) || projectId.length > 256) {
    throw new TypeError("Un identifiant de projet valide est requis.");
  }
  if (!validResourceId(resourceId)) {
    throw new TypeError("Identifiant de ressource collaborative invalide.");
  }
  if (typeof persistLocally !== "boolean") {
    throw new TypeError("persistLocally doit être booléen.");
  }
  if (typeof onPersistenceError !== "function") {
    throw new TypeError("onPersistenceError doit être une fonction.");
  }

  const records = persistLocally ? await listOperations(database, productId, projectId) : [];
  const persistenceOrigin = Object.freeze({ kind: "paillasse-persistence" });
  const doc = new Y.Doc({ guid: projectId + ":" + resourceId });
  const history = records
    .filter(record => record?.type === SHARED_UPDATE_TYPE &&
      record?.schemaVersion === SHARED_UPDATE_VERSION && record?.resourceId === resourceId)
    .sort((left, right) => String(left.createdAt || "").localeCompare(String(right.createdAt || "")));

  try {
    for (const record of history) {
      const update = updateBytes(record.payload);
      if (!update.byteLength || update.byteLength > MAX_SHARED_UPDATE_BYTES) {
        throw new Error("Une mise à jour collaborative persistée possède une taille invalide.");
      }
      Y.applyUpdate(doc, update, persistenceOrigin);
    }
  } catch (error) {
    doc.destroy();
    throw error;
  }

  let closed = false;
  let draining = null;
  let persistenceError = null;
  const pending = [];

  async function drain() {
    if (draining) {
      await draining;
      if (persistenceError) throw persistenceError;
      return;
    }
    draining = (async () => {
      while (pending.length) {
        const record = pending[0];
        try {
          await addOperation(database, productId, record);
          pending.shift();
          if (persistenceError) {
            persistenceError = null;
            try { onPersistenceError(null); } catch {}
          }
        } catch (error) {
          persistenceError = error;
          try { onPersistenceError(error); } catch {}
          break;
        }
      }
    })();
    try { await draining; }
    finally { draining = null; }
    if (persistenceError) throw persistenceError;
  }

  function persistUpdate(update, origin) {
    if (closed || !persistLocally || origin === persistenceOrigin) return;
    const bytes = updateBytes(update);
    if (!bytes.byteLength || bytes.byteLength > MAX_SHARED_UPDATE_BYTES) {
      persistenceError = new Error("La mise à jour collaborative dépasse la taille autorisée.");
      try { onPersistenceError(persistenceError); } catch {}
      return;
    }
    let opId;
    try { opId = createOperationId(); }
    catch (error) {
      persistenceError = error;
      try { onPersistenceError(error); } catch {}
      return;
    }
    pending.push({
      opId,
      projectId,
      resourceId,
      type: SHARED_UPDATE_TYPE,
      schemaVersion: SHARED_UPDATE_VERSION,
      payload: bytes.slice(),
      createdAt: new Date().toISOString()
    });
    void drain().catch(() => {});
  }

  doc.on("update", persistUpdate);

  async function flush() {
    if (draining) await draining;
    if (pending.length) await drain();
    if (persistenceError) throw persistenceError;
    if (pending.length) throw new Error("Des mises à jour collaboratives restent à persister.");
  }

  return {
    doc,
    persistLocally,
    text: doc.getText("content"),
    metadata: doc.getMap("metadata"),
    applyRemoteUpdate(update, origin = null) {
      if (closed) throw new Error("Le document collaboratif est fermé.");
      const bytes = updateBytes(update);
      if (!bytes.byteLength || bytes.byteLength > MAX_SHARED_UPDATE_BYTES) {
        throw new TypeError("Mise à jour collaborative vide ou trop volumineuse.");
      }
      Y.applyUpdate(doc, bytes, origin);
    },
    applySnapshot(update, { persistLocally: persistSnapshotLocally = true } = {}) {
      if (closed) throw new Error("Le document collaboratif est fermé.");
      if (typeof persistSnapshotLocally !== "boolean") throw new TypeError("persistLocally doit être booléen.");
      const bytes = updateBytes(update);
      if (!bytes.byteLength || bytes.byteLength > MAX_SHARED_UPDATE_BYTES) {
        throw new TypeError("Snapshot collaboratif vide ou trop volumineux.");
      }
      Y.applyUpdate(doc, bytes, persistSnapshotLocally ? null : persistenceOrigin);
    },
    encodeStateAsUpdate() {
      if (closed) throw new Error("Le document collaboratif est fermé.");
      return Y.encodeStateAsUpdate(doc);
    },
    async flush() {
      if (closed) throw new Error("Le document collaboratif est fermé.");
      await flush();
    },
    async close() {
      if (closed) return;
      await flush();
      closed = true;
      doc.off("update", persistUpdate);
      doc.destroy();
    }
  };
}
