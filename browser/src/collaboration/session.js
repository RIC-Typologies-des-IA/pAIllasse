import { createInvitation, validateInvitation } from "./invitation.js";
import { createNostrSignalingClient } from "./nostr-signaling.js";
import { createWebRTCConnection, resolveIceServers } from "./webrtc.js";
import { createYjsProvider } from "./yjs-provider.js";

const createId = () => globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2, 8);

function assertSharedProject(sharedProject, projectId) {
  if (!sharedProject?.doc || sharedProject.root?.get("projectId") !== projectId) {
    throw new Error("Le document partagé ne correspond pas à l'identité du projet.");
  }
}

export async function createCollaborationHost({
  projectId,
  hostSecretKey,
  relays,
  baseUrl,
  sharedProject,
  accessPolicy,
  hostRoleId,
  iceServers = [],
  resolveCredential = null,
  maxPeers = 8,
  user = null,
  RTCPeerConnectionImpl,
  onJoinRequest = () => {},
  onPeerConnected = () => {},
  onPeerDisconnected = () => {},
  onError = () => {}
} = {}) {
  assertSharedProject(sharedProject, projectId);
  if (!accessPolicy?.can || !accessPolicy?.requestJoin || !accessPolicy?.approveJoinRequest) throw new Error("Une politique d'accès est requise.");
  if (!accessPolicy.can(hostRoleId, "invite")) throw new Error("Le rôle courant ne peut pas inviter de participants.");
  if (accessPolicy.approvalRequired && !accessPolicy.can(hostRoleId, "approve") && !accessPolicy.can(hostRoleId, "manage")) {
    throw new Error("Le rôle courant ne peut pas approuver les demandes d'accès.");
  }
  if (!Number.isInteger(maxPeers) || maxPeers < 1 || maxPeers > 32) throw new Error("Limite de pairs invalide.");

  const created = await createInvitation({ projectId, hostSecretKey, relays, baseUrl });
  const invitation = created.invitation;
  const signaling = await createNostrSignalingClient({ secretKey: hostSecretKey, invitation });
  const resolvedIceServers = await resolveIceServers(iceServers, resolveCredential);
  const peers = new Map();
  const pending = new Map();
  let closed = false;

  const reportError = error => {
    try { onError(error); } catch { /* callback isolé */ }
  };
  const send = (pubkey, type, payload) => signaling.send(pubkey, type, payload).catch(reportError);

  const closePeer = (pubkey, reason = "closed") => {
    const peer = peers.get(pubkey);
    if (!peer || peer.closing) return;
    peer.closing = true;
    peers.delete(pubkey);
    peer.provider?.close();
    peer.connection?.close();
    try { onPeerDisconnected({ pubkey, roleId: peer.roleId, participant: peer.participant, reason }); } catch (error) { reportError(error); }
  };

  const reject = async (pubkey, reason = "rejected") => {
    const item = pending.get(pubkey);
    if (!item) return { status: "not-pending" };
    const decision = accessPolicy.rejectJoinRequest(item.request, hostRoleId, reason);
    if (decision.status !== "rejected") return decision;
    pending.delete(pubkey);
    await signaling.send(pubkey, "join-rejected", { reason });
    return decision;
  };

  const accept = async (pubkey, item, roleId) => {
    if (closed) throw new Error("Session de collaboration fermée.");
    if (peers.size >= maxPeers) {
      pending.delete(pubkey);
      await signaling.send(pubkey, "join-rejected", { reason: "capacity" });
      return { status: "rejected", reason: "capacity" };
    }
    const peer = {
      pubkey,
      roleId,
      participant: item.participant,
      sessionId: createId(),
      connection: null,
      provider: null,
      closing: false
    };
    const connection = createWebRTCConnection({
      iceServers: resolvedIceServers,
      RTCPeerConnectionImpl,
      initiator: false,
      onSignal: signal => signaling.send(pubkey, signal.type, { candidate: signal.candidate }),
      onOpen: () => {
        peer.provider = createYjsProvider({
          doc: sharedProject.doc,
          channel: connection.dataChannel,
          user,
          canSendUpdate: () => accessPolicy.can(hostRoleId, "write"),
          canApplyUpdate: () => accessPolicy.can(roleId, "write"),
          onError: reportError
        });
        try { onPeerConnected({ pubkey, roleId, participant: peer.participant, sessionId: peer.sessionId }); } catch (error) { reportError(error); }
      },
      onClose: () => closePeer(pubkey, "connection-closed"),
      onError: reportError
    });
    peer.connection = connection;
    peers.set(pubkey, peer);
    pending.delete(pubkey);
    try {
      await signaling.send(pubkey, "join-accepted", { roleId, sessionId: peer.sessionId });
    } catch (error) {
      closePeer(pubkey, "signaling-failed");
      throw error;
    }
    return { status: "approved", roleId, sessionId: peer.sessionId };
  };

  const approve = async (pubkey, roleId) => {
    const item = pending.get(pubkey);
    if (!item) return { status: "not-pending" };
    const decision = accessPolicy.approveJoinRequest(item.request, hostRoleId, roleId);
    if (decision.status !== "approved") return decision;
    return accept(pubkey, item, decision.roleId);
  };

  const handleMessage = async message => {
    if (closed) return;
    const pubkey = message.senderPubkey;
    if (message.type === "join-request") {
      if (peers.has(pubkey) || pending.has(pubkey)) return;
      if (peers.size + pending.size >= maxPeers) {
        await signaling.send(pubkey, "join-rejected", { reason: "capacity" });
        return;
      }
      const participant = message.payload.participant || null;
      const request = accessPolicy.requestJoin({
        id: message.id,
        participant,
        requestedRoleId: message.payload.requestedRoleId
      });
      if (request.status === "approved") {
        await accept(pubkey, { request, participant }, request.roleId);
      } else if (request.status === "pending") {
        const item = { request, participant };
        pending.set(pubkey, item);
        try {
          onJoinRequest({
            pubkey,
            participant,
            request,
            roles: accessPolicy.roles,
            approve: roleId => approve(pubkey, roleId),
            reject: reason => reject(pubkey, reason)
          });
        } catch (error) {
          reportError(error);
        }
      } else {
        await signaling.send(pubkey, "join-rejected", { reason: request.reason || "policy-denied" });
      }
      return;
    }

    const peer = peers.get(pubkey);
    if (!peer) return;
    if (message.type === "offer") {
      const answer = await peer.connection.acceptOffer(message.payload.description);
      await signaling.send(pubkey, "answer", { description: answer });
    } else if (message.type === "ice-candidate") {
      await peer.connection.addIceCandidate(message.payload.candidate);
    } else if (message.type === "peer-disconnect") {
      closePeer(pubkey, message.payload.reason || "peer-disconnect");
    }
  };

  signaling.subscribe({
    onMessage: message => { void handleMessage(message).catch(reportError); },
    onError: reportError
  });

  return {
    invitation,
    url: created.url,
    signaling,
    get peers() {
      return [...peers.values()].map(peer => ({ pubkey: peer.pubkey, roleId: peer.roleId, participant: peer.participant, sessionId: peer.sessionId }));
    },
    get pendingRequests() {
      return [...pending.entries()].map(([pubkey, item]) => ({ pubkey, participant: item.participant, request: item.request }));
    },
    approve,
    reject,
    async close() {
      if (closed) return;
      closed = true;
      for (const pubkey of [...peers.keys()]) closePeer(pubkey, "host-closed");
      pending.clear();
      await signaling.close();
    }
  };
}

export async function joinCollaboration({
  invitation: invitationInput,
  guestSecretKey,
  sharedProject,
  participant = null,
  requestedRoleId = null,
  accessPolicy = null,
  iceServers = [],
  resolveCredential = null,
  user = null,
  RTCPeerConnectionImpl,
  onJoined = () => {},
  onRejected = () => {},
  onPeerConnected = () => {},
  onPeerDisconnected = () => {},
  onError = () => {}
} = {}) {
  const invitation = await validateInvitation(invitationInput);
  assertSharedProject(sharedProject, invitation.projectId);
  const signaling = await createNostrSignalingClient({ secretKey: guestSecretKey, invitation });
  const resolvedIceServers = await resolveIceServers(iceServers, resolveCredential);
  let connection = null, provider = null, roleId = null, sessionId = null;
  let closed = false, connectedNotified = false;

  const reportError = error => {
    try { onError(error); } catch { /* callback isolé */ }
  };
  const cleanup = async (notifyPeer = false, reason = "closed") => {
    if (closed) return;
    closed = true;
    if (notifyPeer && roleId) {
      try { await signaling.send(invitation.hostPubkey, "peer-disconnect", { reason }); } catch (error) { reportError(error); }
    }
    provider?.close();
    connection?.close();
    await signaling.close();
    if (connectedNotified) {
      connectedNotified = false;
      try { onPeerDisconnected({ roleId, sessionId, reason }); } catch (error) { reportError(error); }
    }
  };

  const handleMessage = async message => {
    if (closed) return;
    if (message.type === "join-accepted") {
      if (connection) return;
      roleId = message.payload.roleId;
      sessionId = message.payload.sessionId;
      if (accessPolicy?.role && !accessPolicy.role(roleId)) {
        await cleanup(false, "unknown-role");
        reportError(new Error("Le rôle accordé par l'hôte est inconnu du produit."));
        return;
      }
      connection = createWebRTCConnection({
        iceServers: resolvedIceServers,
        RTCPeerConnectionImpl,
        initiator: true,
        onSignal: signal => signaling.send(invitation.hostPubkey, signal.type, { candidate: signal.candidate }),
        onOpen: () => {
          provider = createYjsProvider({
            doc: sharedProject.doc,
            channel: connection.dataChannel,
            user,
            canSendUpdate: () => accessPolicy?.can?.(roleId, "write") === true,
            canApplyUpdate: () => true,
            onError: reportError
          });
          connectedNotified = true;
          try { onPeerConnected({ roleId, sessionId }); } catch (error) { reportError(error); }
        },
        onClose: () => { void cleanup(false, "connection-closed"); },
        onError: reportError
      });
      try { onJoined({ roleId, sessionId }); } catch (error) { reportError(error); }
      const offer = await connection.createOffer();
      await signaling.send(invitation.hostPubkey, "offer", { description: offer });
    } else if (message.type === "join-rejected") {
      try { onRejected(message.payload.reason || "rejected"); } catch (error) { reportError(error); }
      await cleanup(false, "rejected");
    } else if (message.type === "answer" && connection) {
      await connection.acceptAnswer(message.payload.description);
    } else if (message.type === "ice-candidate" && connection) {
      await connection.addIceCandidate(message.payload.candidate);
    } else if (message.type === "peer-disconnect") {
      await cleanup(false, message.payload.reason || "peer-disconnect");
    }
  };

  signaling.subscribe({
    onMessage: message => { void handleMessage(message).catch(reportError); },
    onError: reportError
  });
  await signaling.send(invitation.hostPubkey, "join-request", {
    participant,
    requestedRoleId,
    capabilities: ["webrtc-datachannel-v1", "yjs-v1", "awareness-v1"]
  });

  return {
    invitation,
    signaling,
    get roleId() { return roleId; },
    get sessionId() { return sessionId; },
    get connection() { return connection; },
    get provider() { return provider; },
    close: () => cleanup(true, "guest-closed")
  };
}
