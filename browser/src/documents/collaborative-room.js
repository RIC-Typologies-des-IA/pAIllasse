import { createWebRtcMesh } from "../collaboration/webrtc-mesh.js";
import { createGatewayBackedWebRtcMesh } from "../collaboration/gateway-network.js";
import { openCollaborativeBlockDocumentSession } from "./collaborative-session.js";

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
  onPersistenceError = () => {},
  onPeerState = () => {},
  onError = () => {}
} = {}) {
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
