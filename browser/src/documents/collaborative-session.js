import { openSharedDocument } from "../collaboration/shared-document.js";
import { createPeerSyncHub } from "../collaboration/peer-sync.js";
import { createYjsBlockDocumentAdapter } from "./yjs-adapter.js";
import { createYjsAnnotationAdapter } from "./yjs-annotations.js";

const ALLOWED_PERMISSIONS = new Set(["read", "write"]);
const SNAPSHOT_DIGEST = /^[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;

function requireVerifiedLocalAccess(value) {
  if (!value || value.allowed !== true || !Array.isArray(value.permissions) ||
      value.permissions.length === 0 ||
      value.permissions.some(permission => !ALLOWED_PERMISSIONS.has(permission)) ||
      new Set(value.permissions).size !== value.permissions.length ||
      !value.permissions.includes("read")) {
    throw new Error("Un accès local vérifié avec la permission read est requis.");
  }
  return [...value.permissions];
}

function readOnlyBlocks(adapter, ensureOpen) {
  return Object.freeze({
    snapshot: () => { ensureOpen(); return adapter.snapshot(); },
    observe: listener => { ensureOpen(); return adapter.observe(listener); }
  });
}

function readOnlyComments(adapter, ensureOpen) {
  return Object.freeze({
    listComments: () => { ensureOpen(); return adapter.listComments(); },
    resolveCommentAnchor: id => { ensureOpen(); return adapter.resolveCommentAnchor(id); },
    observe: listener => { ensureOpen(); return adapter.observe(listener); }
  });
}

/**
 * Compose append-only Yjs persistence, the block/comment adapters and the
 * deny-by-default peer sync hub for one already-authorized project resource.
 *
 * verifiedLocalAccess must be the result of the caller's signed local access
 * verification. authorizePeer must verify each remote identity proof and grant.
 */
export async function openCollaborativeBlockDocumentSession({
  database,
  productId,
  projectId,
  resourceId,
  verifiedLocalAccess,
  authorizePeer,
  initialDocument = null,
  persistLocally = true,
  onPersistenceError = () => {},
  onPeerError = () => {}
} = {}) {
  if (typeof persistLocally !== "boolean") throw new TypeError("persistLocally doit être booléen.");
  const localPermissions = requireVerifiedLocalAccess(verifiedLocalAccess);
  const writable = localPermissions.includes("write");
  if (typeof authorizePeer !== "function") {
    throw new TypeError("authorizePeer est obligatoire pour autoriser chaque pair distant.");
  }
  if (typeof onPeerError !== "function") throw new TypeError("onPeerError doit être une fonction.");
  if (initialDocument && !writable) {
    throw new Error("Un participant en lecture seule ne peut pas initialiser le document partagé.");
  }

  const shared = await openSharedDocument({
    database, productId, projectId, resourceId, persistLocally, onPersistenceError
  });
  try {
    const blockAdapter = createYjsBlockDocumentAdapter(shared.doc);
    if (initialDocument) blockAdapter.initialize(initialDocument);
    const commentAdapter = createYjsAnnotationAdapter(shared.doc, blockAdapter);
    // Snapshot references share the authenticated Yjs document transport, while
    // immutable blobs remain in the independently routed document-storage gateway.
    const snapshotReferenceEvents = shared.doc.getArray("paillasse:snapshot-reference-events");
    function normalizeSnapshotReference(reference) {
      if (!reference || reference.projectId !== projectId || reference.resourceId !== resourceId ||
          !SNAPSHOT_ID.test(reference.revisionId || "") || !SNAPSHOT_DIGEST.test(reference.digest || "") ||
          (reference.gatewayId !== undefined && !SNAPSHOT_ID.test(reference.gatewayId)) ||
          (reference.machineId !== undefined && !/^machine:[a-f0-9]{64}$/.test(reference.machineId))) {
        throw new Error("Référence de snapshot invalide pour cette ressource collaborative.");
      }
      return Object.freeze({
        projectId, resourceId, revisionId: reference.revisionId, digest: reference.digest,
        ...(reference.gatewayId ? { gatewayId: reference.gatewayId } : {}),
        ...(reference.machineId ? { machineId: reference.machineId } : {}),
        byteLength: Number.isSafeInteger(reference.byteLength) && reference.byteLength >= 0
          ? reference.byteLength : null,
        createdAt: typeof reference.createdAt === "string" ? reference.createdAt : new Date().toISOString()
      });
    }
    const hub = createPeerSyncHub({
      doc: shared.doc,
      localPermissions,
      authorizePeer,
      onError: onPeerError
    });
    let closed = false;
    let closePromise = null;

    function ensureOpen() {
      if (closed) throw new Error("La session documentaire collaborative est fermée.");
    }
    function readSnapshotReferences() {
      ensureOpen();
      const byRevision = new Map();
      for (const raw of snapshotReferenceEvents.toArray()) {
        const reference = normalizeSnapshotReference(raw);
        const previous = byRevision.get(reference.revisionId);
        if (previous && previous.digest !== reference.digest) {
          throw new Error("Conflit distribué : une révision référence plusieurs snapshots immuables.");
        }
        if (!previous) byRevision.set(reference.revisionId, reference);
      }
      return [...byRevision.values()];
    }
    function findSnapshotReference(revisionId) {
      if (typeof revisionId !== "string" || !SNAPSHOT_ID.test(revisionId)) throw new TypeError("revisionId invalide.");
      return readSnapshotReferences().find(reference => reference.revisionId === revisionId) || null;
    }
    function appendSnapshotReference(reference) {
      ensureOpen();
      if (!writable) throw new Error("La permission write est requise pour publier une référence de snapshot.");
      const normalized = normalizeSnapshotReference(reference);
      const existing = findSnapshotReference(normalized.revisionId);
      if (existing) {
        if (existing.digest !== normalized.digest) throw new Error("Cette révision est déjà liée à un autre snapshot immuable.");
        return existing;
      }
      // Y.Array preserves concurrent appends. Unlike a Y.Map, it cannot silently
      // overwrite another participant's conflicting revision/digest pair.
      snapshotReferenceEvents.push([normalized]);
      return normalized;
    }
    const invoke = operation => (...args) => {
      ensureOpen();
      return operation(...args);
    };

    const blocks = writable ? Object.freeze({
      snapshot: invoke(() => blockAdapter.snapshot()),
      observe: invoke(listener => blockAdapter.observe(listener)),
      initialize: invoke(document => blockAdapter.initialize(document)),
      setTitle: invoke(title => blockAdapter.setTitle(title)),
      insertBlock: invoke((block, index) => blockAdapter.insertBlock(block, index)),
      deleteBlock: invoke(id => blockAdapter.deleteBlock(id)),
      moveBlock: invoke((id, index) => blockAdapter.moveBlock(id, index)),
      updateBlockText: invoke((id, index, deleteCount, text) => blockAdapter.updateBlockText(id, index, deleteCount, text)),
      replaceBlockText: invoke((id, text) => blockAdapter.replaceBlockText(id, text)),
      setBlockAttribute: invoke((id, key, value) => blockAdapter.setBlockAttribute(id, key, value)),
      updateTableCell: invoke((id, row, cell, value) => blockAdapter.updateTableCell(id, row, cell, value))
    }) : readOnlyBlocks(blockAdapter, ensureOpen);

    const comments = writable ? Object.freeze({
      listComments: invoke(() => commentAdapter.listComments()),
      resolveCommentAnchor: invoke(id => commentAdapter.resolveCommentAnchor(id)),
      observe: invoke(listener => commentAdapter.observe(listener)),
      createComment: invoke(input => commentAdapter.createComment(input)),
      replyToComment: invoke((id, input) => commentAdapter.replyToComment(id, input)),
      setCommentResolved: invoke((id, resolved) => commentAdapter.setCommentResolved(id, resolved))
    }) : readOnlyComments(commentAdapter, ensureOpen);

    return Object.freeze({
      productId,
      projectId,
      resourceId,
      permissions: Object.freeze(localPermissions),
      persistLocally,
      blocks,
      comments,
      get peerIds() { return [...hub.peerIds]; },
      attachDataChannel(peerId, channel, context) {
        ensureOpen();
        return hub.attachDataChannel(peerId, channel, context);
      },
      revokePeer(peerId) {
        ensureOpen();
        return hub.revokePeer(peerId);
      },
      exportSnapshot() {
        ensureOpen();
        return shared.encodeStateAsUpdate();
      },
      applySnapshot(update, options) {
        ensureOpen();
        shared.applySnapshot(update, options);
      },
      listSnapshotReferences: readSnapshotReferences,
      findSnapshotReference,
      registerSnapshotReference: appendSnapshotReference,
      async flush() {
        ensureOpen();
        await shared.flush();
      },
      async close() {
        if (closePromise) return closePromise;
        closed = true;
        closePromise = (async () => {
          // Stop remote writes first, then persist the final local Yjs state.
          hub.close();
          await shared.flush();
          await shared.close();
        })();
        try {
          await closePromise;
        } catch (error) {
          // Keep the session read-only, but permit an explicit close retry after
          // a transient persistence failure.
          closePromise = null;
          throw error;
        }
      }
    });
  } catch (error) {
    try { await shared.close(); } catch {}
    throw error;
  }
}
