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

function readOnlyBlocks(adapter) {
  return Object.freeze({
    snapshot: () => adapter.snapshot(),
    observe: listener => adapter.observe(listener),
    createRelativeTextAnchor: (blockId, start, end) => adapter.createRelativeTextAnchor(blockId, start, end),
    resolveRelativeTextAnchor: (blockId, start, end) => adapter.resolveRelativeTextAnchor(blockId, start, end),
    createRelativeTextSelection: (blockId, start, end) => adapter.createRelativeTextSelection(blockId, start, end),
    resolveRelativeTextSelection: (blockId, start, end) => adapter.resolveRelativeTextSelection(blockId, start, end)
  });
}

function readOnlyComments(adapter) {
  return Object.freeze({
    listComments: () => adapter.listComments(),
    resolveCommentAnchor: id => adapter.resolveCommentAnchor(id),
    observe: listener => adapter.observe(listener)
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

    const blocks = writable ? Object.freeze({
      snapshot: () => blockAdapter.snapshot(),
      observe: listener => blockAdapter.observe(listener),
      initialize: document => blockAdapter.initialize(document),
      setTitle: title => blockAdapter.setTitle(title),
      insertBlock: (block, index) => blockAdapter.insertBlock(block, index),
      deleteBlock: id => blockAdapter.deleteBlock(id),
      moveBlock: (id, index) => blockAdapter.moveBlock(id, index),
      updateBlockText: (id, index, deleteCount, text) => blockAdapter.updateBlockText(id, index, deleteCount, text),
      replaceBlockText: (id, text) => blockAdapter.replaceBlockText(id, text),
      setBlockAttribute: (id, key, value) => blockAdapter.setBlockAttribute(id, key, value),
      updateTableCell: (id, row, cell, value) => blockAdapter.updateTableCell(id, row, cell, value),
      createRelativeTextAnchor: (id, start, end) => blockAdapter.createRelativeTextAnchor(id, start, end),
      resolveRelativeTextAnchor: (id, start, end) => blockAdapter.resolveRelativeTextAnchor(id, start, end),
      createRelativeTextSelection: (id, start, end) => blockAdapter.createRelativeTextSelection(id, start, end),
      resolveRelativeTextSelection: (id, start, end) => blockAdapter.resolveRelativeTextSelection(id, start, end)
    }) : readOnlyBlocks(blockAdapter);

    const comments = writable ? Object.freeze({
      listComments: () => commentAdapter.listComments(),
      resolveCommentAnchor: id => commentAdapter.resolveCommentAnchor(id),
      observe: listener => commentAdapter.observe(listener),
      createComment: input => commentAdapter.createComment(input),
      replyToComment: (id, input) => commentAdapter.replyToComment(id, input),
      setCommentResolved: (id, resolved) => commentAdapter.setCommentResolved(id, resolved)
    }) : readOnlyComments(commentAdapter);

    function ensureOpen() {
      if (closed) throw new Error("La session documentaire collaborative est fermée.");
    }

    return Object.freeze({
      productId,
      projectId,
      resourceId,
      permissions: Object.freeze(localPermissions),
      blocks,
      comments,
      publishPresence(value) {
        ensureOpen();
        return hub.publishPresence(value);
      },
      get peerPresence() { return hub.peerPresence; },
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
        if (closed) return;
        await shared.flush();
        hub.close();
        await shared.close();
        closed = true;
      }
    });
  } catch (error) {
    try { await shared.close(); } catch {}
    throw error;
  }
}
