import { appendProjectSnapshotReference, findProjectSnapshotReference } from "./snapshot-manifest.js";

function requireRoom(room) {
  if (!room || typeof room.projectId !== "string" || typeof room.resourceId !== "string" ||
      typeof room.flush !== "function" || typeof room.exportSnapshot !== "function" ||
      typeof room.applySnapshot !== "function") {
    throw new TypeError("Une salle documentaire collaborative ouverte est requise.");
  }
}

function requireStorage(storage) {
  if (!storage || typeof storage.putVersion !== "function" || typeof storage.getVersion !== "function") {
    throw new TypeError("Un adaptateur de stockage documentaire gateway est requis.");
  }
}

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128) {
    throw new TypeError(label + " invalide.");
  }
  return value;
}

/** Publish a consistent Yjs snapshot to the selected document-storage gateway. */
export async function publishCollaborativeDocumentSnapshot({
  room, storage, revisionId, requestId, database = null, productId = null
} = {}) {
  requireRoom(room);
  requireStorage(storage);
  if ((database === null) !== (productId === null)) throw new TypeError("database et productId doivent être fournis ensemble.");
  const revision = requireText(revisionId, "revisionId");
  const request = requireText(requestId, "requestId");
  await room.flush();
  const content = room.exportSnapshot();
  const reference = await storage.putVersion({
    projectId: room.projectId,
    resourceId: room.resourceId,
    revisionId: revision,
    content,
    requestId: request
  });
  const completeReference = {
    ...reference, projectId: room.projectId, resourceId: room.resourceId,
    revisionId: revision
  };
  if (database) await appendProjectSnapshotReference(database, productId, completeReference);
  if (typeof room.registerSnapshotReference === "function") {
    room.registerSnapshotReference(completeReference);
    await room.flush();
  }
  return reference;
}

/** Restore an explicitly referenced immutable snapshot into the collaborative CRDT. */
export async function restoreCollaborativeDocumentSnapshot({
  room, storage, reference = null, database = null, productId = null,
  revisionId = null, requestId, persistLocally = true
} = {}) {
  requireRoom(room);
  requireStorage(storage);
  if (reference === null) {
    if (typeof revisionId !== "string" || !revisionId.trim()) {
      throw new TypeError("Une référence explicite ou un identifiant de révision est requis.");
    }
    reference = typeof room.findSnapshotReference === "function"
      ? room.findSnapshotReference(revisionId) : null;
    if (!reference && database && typeof productId === "string") {
      reference = await findProjectSnapshotReference(database, productId, room.projectId, room.resourceId, revisionId);
    }
  }
  if (!reference || reference.projectId !== room.projectId ||
      reference.resourceId !== room.resourceId ||
      typeof reference.revisionId !== "string" ||
      typeof reference.digest !== "string") {
    throw new Error("La référence du snapshot ne correspond pas à cette ressource documentaire.");
  }
  const bytes = await storage.getVersion({
    projectId: reference.projectId,
    resourceId: reference.resourceId,
    revisionId: reference.revisionId,
    digest: reference.digest,
    gatewayId: reference.gatewayId ?? null,
    machineId: reference.machineId ?? null,
    requestId: requireText(requestId, "requestId")
  });
  room.applySnapshot(bytes, { persistLocally });
  return Object.freeze({
    projectId: reference.projectId,
    resourceId: reference.resourceId,
    revisionId: reference.revisionId,
    digest: reference.digest,
    byteLength: bytes.byteLength
  });
}
