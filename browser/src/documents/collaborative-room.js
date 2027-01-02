import { createWebRtcMesh } from "../collaboration/webrtc-mesh.js";
import { createGatewayBackedWebRtcMesh } from "../collaboration/gateway-network.js";
import { openCollaborativeBlockDocumentSession } from "./collaborative-session.js";
import { publishCollaborativeDocumentSnapshot, restoreCollaborativeDocumentSnapshot } from "./gateway-snapshots.js";

const MESH_AUTHORIZATION_CONTEXT = "paillasse/authorized-webrtc-mesh";

export async function openCollaborativeBlockDocumentRoom({
  database,
  productId,
  projectId,
  resourceId,
  verifiedLocalAccess,
  signaling,
  authorizePeer,
  identityProofProvider,
  accessGrant = null,
  iceServers = [],
  gatewayRouter = null,
  useTurnRelay = false,
  initialDocument = null,
  persistLocally = true,
  gatewayStorage = null,
  remoteSnapshotRef = null,
  remoteSnapshotRevisionId = null,
  remoteSnapshotRequestId = null,
  onPersistenceError = () => {},
  onPeerState = () => {},
  onError = () => {}
} = {}) {
  if (typeof persistLocally !== "boolean") throw new TypeError("persistLocally doit être booléen.");
  if (!persistLocally && (!gatewayStorage || typeof gatewayStorage.putVersion !== "function" ||
      typeof gatewayStorage.getVersion !== "function")) {
    throw new TypeError("Le mode distant exige un adaptateur gateway document-storage.");
  }
  if (gatewayStorage && (typeof gatewayStorage.putVersion !== "function" ||
      typeof gatewayStorage.getVersion !== "function")) {
    throw new TypeError("gatewayStorage doit fournir putVersion et getVersion.");
  }
  if (remoteSnapshotRef && remoteSnapshotRevisionId) {
    throw new TypeError("Fournissez une référence distante ou un identifiant de révision, pas les deux.");
  }
  if ((remoteSnapshotRef || remoteSnapshotRevisionId) && (!gatewayStorage || !remoteSnapshotRequestId)) {
    throw new TypeError("La restauration distante exige gatewayStorage et remoteSnapshotRequestId.");
  }
  if ((remoteSnapshotRef || remoteSnapshotRevisionId) && initialDocument) {
    throw new Error("Un snapshot distant et un document initial ne peuvent pas être fournis ensemble.");
  }
  if (typeof identityProofProvider !== "function") {
    throw new TypeError("Une fabrique de preuve d'identité de session signée est obligatoire.");
  }
  if (typeof authorizePeer !== "function") {
    throw new TypeError("La politique d'autorisation des pairs est obligatoire.");
  }
  if (typeof onPeerState !== "function" || typeof onError !== "function") {
    throw new TypeError("Les callbacks de session doivent être des fonctions.");
  }

  const verifiedPeers = new Map();
  const session = await openCollaborativeBlockDocumentSession({
    database,
    productId,
    projectId,
    resourceId,
    verifiedLocalAccess,
    initialDocument,
    persistLocally,
    onPersistenceError,
    onPeerError: onError,
    authorizePeer: async ({ peerId, context }) => {
      if (context?.source !== MESH_AUTHORIZATION_CONTEXT) {
        return { allowed: false, reason: "untrusted-channel-source" };
      }
      return verifiedPeers.get(peerId) || { allowed: false, reason: "peer-not-authorized-by-mesh" };
    }
  });

  let mesh;
  try {
    if (remoteSnapshotRef || remoteSnapshotRevisionId) {
      await restoreCollaborativeDocumentSnapshot({
        room: session,
        storage: gatewayStorage,
        reference: remoteSnapshotRef,
        ...(remoteSnapshotRevisionId ? { database, productId, revisionId: remoteSnapshotRevisionId } : {}),
        requestId: remoteSnapshotRequestId,
        persistLocally
      });
    }
    const createMesh = gatewayRouter && useTurnRelay
      ? createGatewayBackedWebRtcMesh
      : createWebRtcMesh;
    mesh = createMesh({
      ...(gatewayRouter && useTurnRelay ? { router: gatewayRouter, useTurnRelay: true } : {}),
      signaling,
      projectId,
      identityProofProvider,
      accessGrant,
      iceServers,
      authorizePeer,
      onPeerState,
      onError,
      onDataChannel: async ({ peerId, channel, authorization }) => {
        if (authorization?.allowed !== true) {
          throw new Error("Le maillage a transmis un canal sans autorisation vérifiée.");
        }
        verifiedPeers.set(peerId, authorization);
        try {
          const detach = await session.attachDataChannel(peerId, channel, {
            source: MESH_AUTHORIZATION_CONTEXT
          });
          return () => {
            verifiedPeers.delete(peerId);
            detach();
          };
        } catch (error) {
          verifiedPeers.delete(peerId);
          throw error;
        }
      }
    });
    await mesh.start();
  } catch (error) {
    try { mesh?.close(); } catch {}
    verifiedPeers.clear();
    try { await session.close(); } catch {}
    throw error;
  }

  let closed = false;
  let closePromise = null;
  function ensureOpen() {
    if (closed) throw new Error("La salle documentaire collaborative est fermée.");
  }

  return Object.freeze({
    productId,
    projectId,
    resourceId,
    permissions: session.permissions,
    persistLocally,
    blocks: session.blocks,
    comments: session.comments,
    get peerIds() { return [...mesh.peerIds]; },
    get connectedPeerIds() { return [...mesh.connectedPeerIds]; },
    closePeer(peerId) {
      ensureOpen();
      return mesh.closePeer(peerId);
    },
    exportSnapshot() {
      ensureOpen();
      return session.exportSnapshot();
    },
    applySnapshot(update, options) {
      ensureOpen();
      session.applySnapshot(update, options);
    },
    listSnapshotReferences() {
      ensureOpen();
      return session.listSnapshotReferences();
    },
    findSnapshotReference(revisionId) {
      ensureOpen();
      return session.findSnapshotReference(revisionId);
    },
    registerSnapshotReference(reference) {
      ensureOpen();
      return session.registerSnapshotReference(reference);
    },
    async publishRemoteSnapshot({ revisionId, requestId } = {}) {
      ensureOpen();
      if (!gatewayStorage) throw new Error("Aucune gateway de stockage n'est configurée pour cette salle.");
      return publishCollaborativeDocumentSnapshot({
        room: session, storage: gatewayStorage, revisionId, requestId,
        database, productId
      });
    },
    async flush() {
      ensureOpen();
      await session.flush();
    },
    async close() {
      if (closePromise) return closePromise;
      closed = true;
      closePromise = (async () => {
        mesh.close();
        try { signaling.close?.(); } catch {}
        verifiedPeers.clear();
        await session.close();
      })();
      try {
        await closePromise;
      } catch (error) {
        closePromise = null;
        throw error;
      }
    }
  });
}
