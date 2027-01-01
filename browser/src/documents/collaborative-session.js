import { openSharedDocument } from "../collaboration/shared-document.js";
import { createPeerSyncHub } from "../collaboration/peer-sync.js";
import { createYjsBlockDocumentAdapter } from "./yjs-adapter.js";
import { createYjsAnnotationAdapter } from "./yjs-annotations.js";

const ALLOWED_PERMISSIONS = new Set(["read", "write"]);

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
    observe: listener => { ensureOpen(); return adapter.observe(listener); },
    createRelativeTextSelection: (id, start, end) => { ensureOpen(); return adapter.createRelativeTextSelection(id, start, end); },
    resolveRelativeTextSelection: (id, start, end) => { ensureOpen(); return adapter.resolveRelativeTextSelection(id, start, end); }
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
  onPersistenceError = () => {},
  onPeerError = () => {},
  onPeerPresence = () => {}
} = {}) {
  const localPermissions = requireVerifiedLocalAccess(verifiedLocalAccess);
  const writable = localPermissions.includes("write");
  if (typeof authorizePeer !== "function") {
    throw new TypeError("authorizePeer est obligatoire pour autoriser chaque pair distant.");
  }
  if (typeof onPeerError !== "function" || typeof onPeerPresence !== "function") {
    throw new TypeError("onPeerError et onPeerPresence doivent être des fonctions.");
  }
  if (initialDocument && !writable) {
    throw new Error("Un participant en lecture seule ne peut pas initialiser le document partagé.");
  }

  const shared = await openSharedDocument({
    database, productId, projectId, resourceId, onPersistenceError
  });
  try {
    const blockAdapter = createYjsBlockDocumentAdapter(shared.doc);
    if (initialDocument) blockAdapter.initialize(initialDocument);
    const commentAdapter = createYjsAnnotationAdapter(shared.doc, blockAdapter);
    const hub = createPeerSyncHub({
      doc: shared.doc,
      localPermissions,
      authorizePeer,
      onError: onPeerError,
      onPresence: onPeerPresence
    });
    let closed = false;
    let closePromise = null;

    function ensureOpen() {
      if (closed) throw new Error("La session documentaire collaborative est fermée.");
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
      updateTableCell: invoke((id, row, cell, value) => blockAdapter.updateTableCell(id, row, cell, value)),
      createRelativeTextSelection: invoke((id, start, end) => blockAdapter.createRelativeTextSelection(id, start, end)),
      resolveRelativeTextSelection: invoke((id, start, end) => blockAdapter.resolveRelativeTextSelection(id, start, end))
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
      blocks,
      comments,
      publishPresence: invoke(value => hub.publishPresence(value)),
      get peerPresence() { ensureOpen(); return hub.peerPresence; },
      get peerIds() { return [...hub.peerIds]; },
      attachDataChannel(peerId, channel, context) {
        ensureOpen();
        return hub.attachDataChannel(peerId, channel, context);
      },
      revokePeer(peerId) {
        ensureOpen();
        return hub.revokePeer(peerId);
      },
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
