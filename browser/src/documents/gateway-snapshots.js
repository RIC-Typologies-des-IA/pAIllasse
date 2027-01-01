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
  room, storage, revisionId, requestId
} = {}) {
  requireRoom(room);
  requireStorage(storage);
  const revision = requireText(revisionId, "revisionId");
  const request = requireText(requestId, "requestId");
  await room.flush();
  const content = room.exportSnapshot();
  return storage.putVersion({
    projectId: room.projectId,
    resourceId: room.resourceId,
    revisionId: revision,
    content,
    requestId: request
  });
}

/** Restore an explicitly referenced immutable snapshot into the collaborative CRDT. */
export async function restoreCollaborativeDocumentSnapshot({
  room, storage, reference, requestId, persistLocally = true
} = {}) {
  requireRoom(room);
  requireStorage(storage);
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
