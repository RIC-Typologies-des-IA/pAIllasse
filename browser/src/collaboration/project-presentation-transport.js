import { createPresentationSession } from "./presentation.js";
import { WEBRTC_PRESENTATION_CAPABILITY } from "./protocol.js";

const CHANNEL_LABEL = "paillasse-presentation-v1";
const PROTOCOL = "paillasse.project-presentation.v1";
const MAX_MESSAGE_LENGTH = 32_768;
const MAX_ROUTE_LENGTH = 2048;
const PARTICIPANT_ID = /^[0-9a-f]{64}$/i;

function randomId() {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis pour la présentation.");
  }
  return globalThis.crypto.randomUUID();
}

function safeState(value, projectId) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      value.route !== "/projects" || value.route.length > MAX_ROUTE_LENGTH ||
      /[\u0000-\u001f\\\\]/.test(value.route)) {
    throw new TypeError("État de présentation invalide.");
  }
  const resourceId = value.resourceId ?? null;
  if (resourceId !== null && resourceId !== projectId + ":main-document") {
    throw new Error("La présentation ne peut référencer qu'une ressource du projet.");
  }
  if (value.viewId != null || value.anchor != null) {
    throw new Error("Les identifiants de vue et d'ancrage personnels ne sont pas partageables.");
  }
  const scroll = value.scroll ?? { x: 0, y: 0 };
  if (!scroll || typeof scroll !== "object" || Array.isArray(scroll) ||
      !Number.isFinite(scroll.x) || !Number.isFinite(scroll.y) ||
      Math.abs(scroll.x) > 10_000_000 || Math.abs(scroll.y) > 10_000_000) {
    throw new TypeError("Position de défilement invalide.");
  }
  const options = value.options ?? {};
  if (!options || typeof options !== "object" || Array.isArray(options) ||
      (options.synchronizeScroll !== undefined && typeof options.synchronizeScroll !== "boolean") ||
      (options.synchronizeSelection !== undefined && typeof options.synchronizeSelection !== "boolean")) {
    throw new TypeError("Options de présentation invalides.");
  }
  return {
    route: value.route,
    resourceId,
    viewId: null,
    anchor: null,
    scroll: { x: scroll.x, y: scroll.y },
    options: {
      synchronizeScroll: options.synchronizeScroll === true,
      synchronizeSelection: options.synchronizeSelection === true
    }
  };
}

function parseMessage(data) {
  if (typeof data !== "string" || new TextEncoder().encode(data).byteLength > MAX_MESSAGE_LENGTH) return null;
  try {
    const message = JSON.parse(data);
    if (!message || message.protocol !== PROTOCOL || typeof message.type !== "string") return null;
    return message;
  } catch {
    return null;
  }
}

/**
 * Project presentation uses its own WebRTC DataChannel and never attaches to
 * the Yjs/document synchronization channel. Nostr is used only by the mesh for
 * encrypted rendezvous and SDP/ICE signaling.
 */
export function createProjectPresentationTransport({
  signaling,
  projectId,
  meshFactory,
  authorizePeer,
  identityProofProvider,
  accessGrant = null,
  localPermissions = [],
  iceServers = [],
  onPeerState = () => {},
  onError = () => {},
  onSnapshot = () => {}
} = {}) {
  if (!signaling || typeof signaling.publicKey !== "string" ||
      typeof projectId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/.test(projectId) ||
      typeof identityProofProvider !== "function" || typeof authorizePeer !== "function" ||
      typeof meshFactory !== "function" || !Array.isArray(localPermissions) ||
      typeof onPeerState !== "function" || typeof onError !== "function" ||
      typeof onSnapshot !== "function") {
    throw new TypeError("Configuration du transport de présentation invalide.");
  }
  if (!localPermissions.includes("read")) {
    throw new Error("La permission read est requise pour rejoindre une présentation.");
  }

  const localParticipantId = signaling.publicKey;
  const channels = new Map();
  const authorizations = new Map();
  const pendingPromotions = new Map();
  const listeners = new Set();
  let mesh = null;
  let session = null;
  let remoteSnapshot = null;
  let closed = false;
  let coordinator = false;
  let lastEpoch = -1;
  let lastSequence = -1;
  const endedSessions = new Set();

  function report(error, peerId = null) {
    try { onError(error, peerId); } catch {}
  }

  function currentSnapshot() {
    return coordinator ? session?.getSnapshot() || null : remoteSnapshot;
  }

  function publishSnapshot() {
    const snapshot = currentSnapshot();
    if (!snapshot) {
      try { onSnapshot(null); } catch {}
      for (const listener of [...listeners]) { try { listener(null); } catch {} }
      return;
    }
    for (const [peerId, channel] of channels) {
      if (channel.readyState === "open") {
        try { channel.send(JSON.stringify({ protocol: PROTOCOL, type: "snapshot", snapshot })); }
        catch (error) { report(error, peerId); }
      }
    }
    try { onSnapshot(snapshot); } catch {}
    for (const listener of [...listeners]) {
      try { listener(snapshot); } catch {}
    }
  }

  function send(peerId, type, fields = {}) {
    const channel = channels.get(peerId);
    if (!channel || channel.readyState !== "open") return false;
    try {
      const payload = JSON.stringify({ protocol: PROTOCOL, type, ...fields });
      if (new TextEncoder().encode(payload).byteLength > MAX_MESSAGE_LENGTH) {
        throw new RangeError("Message de présentation trop volumineux.");
      }
      channel.send(payload);
      return true;
    } catch (error) {
      report(error, peerId);
      return false;
    }
  }

  function sendHello(peerId) {
    return send(peerId, "hello", { projectId: projectId || null });
  }

  function isAuthorizedPresenter(peerId) {
    return authorizations.get(peerId)?.permissions?.includes("present") === true;
  }

  function broadcast(type, fields = {}) {
    for (const peerId of channels.keys()) send(peerId, type, fields);
  }

  function acceptSnapshot(peerId, snapshot) {
    if (coordinator || !snapshot || !isAuthorizedPresenter(peerId) ||
        snapshot.projectId !== projectId || snapshot.coordinatorId !== peerId ||
        typeof snapshot.sessionId !== "string" || !snapshot.sessionId ||
        endedSessions.has(snapshot.sessionId) ||
        (remoteSnapshot && (remoteSnapshot.sessionId !== snapshot.sessionId ||
          remoteSnapshot.coordinatorId !== snapshot.coordinatorId)) || snapshot.status !== "active" ||
        !Number.isSafeInteger(snapshot.epoch) || snapshot.epoch < 1 ||
        !Number.isSafeInteger(snapshot.sequence) || snapshot.sequence < 0 ||
        snapshot.epoch < lastEpoch ||
        (snapshot.epoch === lastEpoch && snapshot.sequence < lastSequence) ||
        !Array.isArray(snapshot.participants) || !Array.isArray(snapshot.presenters) ||
        snapshot.participants.length > 256 || snapshot.presenters.length > 256 ||
        snapshot.participants.some(id => typeof id !== "string" || !PARTICIPANT_ID.test(id)) ||
        snapshot.presenters.some(id => typeof id !== "string" || !PARTICIPANT_ID.test(id)) ||
        new Set(snapshot.participants).size !== snapshot.participants.length ||
        new Set(snapshot.presenters).size !== snapshot.presenters.length ||
        !snapshot.participants.includes(localParticipantId) ||
        !snapshot.participants.includes(snapshot.coordinatorId) ||
        !snapshot.presenters.includes(snapshot.leadPresenterId) ||
        snapshot.presenters.some(id => !snapshot.participants.includes(id)) ||
        new Set(snapshot.participants).size !== snapshot.participants.length ||
        new Set(snapshot.presenters).size !== snapshot.presenters.length) return false;
    let state;
    try { state = safeState(snapshot.state, projectId); }
    catch { return false; }
    lastEpoch = snapshot.epoch;
    lastSequence = snapshot.sequence;
    remoteSnapshot = {
      ...structuredClone(snapshot),
      state,
      lastCommand: null
    };
    publishSnapshot();
    return true;
  }

  function handleCoordinatorMessage(peerId, message) {
    const authorization = authorizations.get(peerId);
    const snapshot = session?.getSnapshot();
    if (!snapshot || !authorization?.allowed) return;
    if (message.type === "hello") {
      if (message.projectId !== projectId) return;
      session.addParticipant(peerId);
      send(peerId, "snapshot", { snapshot: session.getSnapshot() });
      publishSnapshot();
      return;
    }
    if (message.type === "command-intent") {
      if (!isAuthorizedPresenter(peerId) || message.actorId !== peerId ||
          message.epoch !== snapshot.epoch || typeof message.commandId !== "string") return;
      const payload = message.kind === "navigate"
        ? safeState(message.payload, projectId) : message.payload;
      const command = session.command(peerId, message.kind, payload, message.commandId);
      if (command) publishSnapshot();
      return;
    }
    if (message.type === "promote-intent") {
      if (!isAuthorizedPresenter(peerId) || message.actorId !== snapshot.leadPresenterId ||
          message.epoch !== snapshot.epoch || !channels.has(message.participantId) ||
          !isAuthorizedPresenter(message.participantId) ||
          snapshot.presenters.includes(message.participantId)) return;
      pendingPromotions.set(message.participantId, { actorId: peerId, epoch: snapshot.epoch });
      send(message.participantId, "promote-invite", {
        actorId: peerId, participantId: message.participantId, epoch: snapshot.epoch
      });
      return;
    }
    if (message.type === "promote-accept") {
      const pending = pendingPromotions.get(peerId);
      if (!pending || !isAuthorizedPresenter(peerId) ||
          pending.epoch !== snapshot.epoch || message.epoch !== snapshot.epoch) return;
      session.addCoPresenter(pending.actorId, peerId, { accepted: true });
      pendingPromotions.delete(peerId);
      publishSnapshot();
      return;
    }
    if (message.type === "transfer-request") {
      if (!isAuthorizedPresenter(peerId) || message.actorId !== snapshot.leadPresenterId ||
          message.epoch !== snapshot.epoch || !isAuthorizedPresenter(message.participantId)) return;
      session.requestTransfer(peerId, message.participantId);
      publishSnapshot();
      return;
    }
    if (message.type === "transfer-accept") {
      if (!isAuthorizedPresenter(peerId) || message.epoch !== snapshot.epoch) return;
      session.acceptTransfer(peerId);
      publishSnapshot();
      return;
    }
    if (message.type === "end-intent") {
      if (!isAuthorizedPresenter(peerId) || message.actorId !== peerId ||
          message.epoch !== snapshot.epoch) return;
      session.end(peerId);
      broadcast("ended", { epoch: snapshot.epoch });
      publishSnapshot();
    }
  }

  function handleMessage(peerId, raw) {
    const message = parseMessage(raw);
    if (!message) return;
    try {
      if (coordinator) {
        handleCoordinatorMessage(peerId, message);
      } else if (message.type === "snapshot") {
        acceptSnapshot(peerId, message.snapshot);
      } else if (message.type === "promote-invite" &&
          message.participantId === localParticipantId &&
          peerId === remoteSnapshot?.coordinatorId && isAuthorizedPresenter(peerId) &&
          message.epoch === remoteSnapshot?.epoch &&
          localPermissions.includes("present")) {
        try { onSnapshot({ ...remoteSnapshot, pendingPromotion: true, promotionFrom: peerId }); } catch {}
      } else if (message.type === "ended" &&
          peerId === remoteSnapshot?.coordinatorId &&
          message.epoch === remoteSnapshot?.epoch) {
        endedSessions.add(remoteSnapshot.sessionId);
        remoteSnapshot = null;
        lastEpoch = -1;
        lastSequence = -1;
        publishSnapshot();
      }
    } catch (error) {
      report(error, peerId);
    }
  }

  function attachChannel({ peerId, channel, authorization }) {
    if (channel.label !== CHANNEL_LABEL) {
      throw new Error("Le transport de présentation a reçu un canal inattendu.");
    }
    if (authorization?.allowed !== true || !Array.isArray(authorization.permissions) ||
        !authorization.permissions.includes("read")) {
      throw new Error("Le pair ne possède pas un accès de lecture vérifié au projet.");
    }
    if (channels.has(peerId)) throw new Error("Un canal de présentation existe déjà pour ce pair.");
    authorizations.set(peerId, authorization);
    channels.set(peerId, channel);
    const onMessage = event => handleMessage(peerId, event.data);
    const onOpen = () => sendHello(peerId);
    const onClose = () => {
      channels.delete(peerId);
      authorizations.delete(peerId);
      pendingPromotions.delete(peerId);
      if (coordinator && session) {
        try { session.removeParticipant(peerId); publishSnapshot(); }
        catch (error) { report(error, peerId); }
      } else if (remoteSnapshot?.coordinatorId === peerId) {
        remoteSnapshot = null;
        lastEpoch = -1;
        lastSequence = -1;
        publishSnapshot();
      }
    };
    channel.addEventListener("message", onMessage);
    channel.addEventListener("open", onOpen);
    channel.addEventListener("close", onClose);
    if (channel.readyState === "open") onOpen();
    return () => {
      channel.removeEventListener("message", onMessage);
      channel.removeEventListener("open", onOpen);
      channel.removeEventListener("close", onClose);
      onClose();
    };
  }

  function ensureOpen() {
    if (closed) throw new Error("Le transport de présentation est fermé.");
  }

  function ensureLocalPresenter() {
    ensureOpen();
    if (!localPermissions.includes("present")) {
      throw new Error("Le grant du projet n'accorde pas la capacité de présentation.");
    }
  }

  function emitLocalSnapshot() {
    publishSnapshot();
  }

  return Object.freeze({
    async start() {
      ensureOpen();
      if (mesh) return;
      mesh = meshFactory({
        signaling,
        projectId: projectId,
        identityProofProvider,
        accessGrant,
        iceServers,
        authorizePeer,
        dataChannels: [{ label: CHANNEL_LABEL, ordered: true }],
        capabilities: [WEBRTC_PRESENTATION_CAPABILITY],
        onPeerState: state => {
          try { onPeerState(state); } catch {}
          if (state.state === "closed" && coordinator && session) {
            try { session.removeParticipant(state.peerId); publishSnapshot(); } catch {}
          }
        },
        onError: report,
        onDataChannel: attachChannel
      });
      await mesh.start();
    },
    startPresentation(initialState = { route: "/projects" }) {
      ensureLocalPresenter();
      if (session?.getSnapshot().status === "active") throw new Error("Cette présentation est déjà démarrée.");
      session = null;
      remoteSnapshot = null;
      lastEpoch = -1;
      lastSequence = -1;
      endedSessions.clear();
      const sessionId = randomId();
      await mesh?.startDiscovery?.();
      session = createPresentationSession({
        sessionId,
        projectId: projectId,
        coordinatorId: localParticipantId,
        leadPresenterId: localParticipantId,
        presenters: [localParticipantId],
        participants: [localParticipantId],
        initialState: safeState(initialState, projectId)
      });
      coordinator = true;
      for (const [peerId, authorization] of authorizations) {
        if (authorization?.allowed === true && authorization.permissions?.includes("read")) {
          session.addParticipant(peerId);
        }
      }
      session.subscribe(emitLocalSnapshot);
      publishSnapshot();
      return session.getSnapshot();
    },
    async join() {
      ensureOpen();
      if (coordinator) return session?.getSnapshot() || null;
      await mesh?.startDiscovery?.();
      for (const peerId of channels.keys()) sendHello(peerId);
      return remoteSnapshot;
    },
    command(kind, payload, commandId = randomId()) {
      ensureLocalPresenter();
      if (coordinator) {
        const command = session.command(localParticipantId, kind,
          kind === "navigate" ? safeState(payload, projectId) : payload, commandId);
        publishSnapshot();
        return command;
      }
      const snapshot = remoteSnapshot;
      if (!snapshot || !snapshot.presenters.includes(localParticipantId)) {
        throw new Error("Ce participant n'est pas présentateur dans cette session.");
      }
      if (!send(snapshot.coordinatorId, "command-intent", {
        actorId: localParticipantId, epoch: snapshot.epoch, commandId, kind,
        payload: kind === "navigate" ? safeState(payload, projectId) : payload
      })) throw new Error("Le séquenceur de présentation n'est pas joignable.");
      return true;
    },
    inviteCoPresenter(participantId) {
      ensureLocalPresenter();
      const snapshot = currentSnapshot();
      if (!snapshot || snapshot.leadPresenterId !== localParticipantId ||
          !isAuthorizedPresenter(participantId)) {
        throw new Error("Le destinataire doit être membre du projet avec la capacité present.");
      }
      if (coordinator) {
        pendingPromotions.set(participantId, { actorId: localParticipantId, epoch: snapshot.epoch });
        send(participantId, "promote-invite", {
          actorId: localParticipantId, participantId, epoch: snapshot.epoch
        });
      } else if (!send(snapshot.coordinatorId, "promote-intent", {
        actorId: localParticipantId, participantId, epoch: snapshot.epoch
      })) throw new Error("Le séquenceur de présentation n'est pas joignable.");
    },
    acceptCoPresentation() {
      ensureLocalPresenter();
      if (coordinator) {
        const pending = pendingPromotions.get(localParticipantId);
        if (!pending) throw new Error("Aucune invitation de co-présentation.");
        session.addCoPresenter(pending.actorId, localParticipantId, { accepted: true });
        pendingPromotions.delete(localParticipantId);
        publishSnapshot();
        return true;
      }
      const snapshot = remoteSnapshot;
      if (!snapshot) throw new Error("Aucune présentation active.");
      return send(snapshot.coordinatorId, "promote-accept", {
        participantId: localParticipantId, epoch: snapshot.epoch
      });
    },
    requestTransfer(participantId) {
      ensureLocalPresenter();
      const snapshot = currentSnapshot();
      if (!snapshot || snapshot.leadPresenterId !== localParticipantId ||
          !isAuthorizedPresenter(participantId)) {
        throw new Error("Le transfert exige un destinataire autorisé à présenter.");
      }
      if (coordinator) {
        session.requestTransfer(localParticipantId, participantId);
        publishSnapshot();
      } else {
        send(snapshot.coordinatorId, "transfer-request", {
          actorId: localParticipantId, participantId, epoch: snapshot.epoch
        });
      }
    },
    acceptTransfer() {
      ensureLocalPresenter();
      const snapshot = currentSnapshot();
      if (!snapshot || snapshot.pendingTransfer?.to !== localParticipantId) {
        throw new Error("Aucun transfert de présentation ne vous est destiné.");
      }
      if (coordinator) {
        session.acceptTransfer(localParticipantId);
        publishSnapshot();
      } else {
        send(snapshot.coordinatorId, "transfer-accept", {
          participantId: localParticipantId, epoch: snapshot.epoch
        });
      }
    },
    end() {
      ensureLocalPresenter();
      const snapshot = currentSnapshot();
      if (!snapshot || !snapshot.presenters.includes(localParticipantId)) {
        throw new Error("Seul un présentateur peut terminer la présentation.");
      }
      if (coordinator) {
        session.end(localParticipantId);
        broadcast("ended", { epoch: snapshot.epoch });
        publishSnapshot();
        mesh?.stopDiscovery?.();
      } else if (!send(snapshot.coordinatorId, "end-intent", {
        actorId: localParticipantId, epoch: snapshot.epoch
      })) throw new Error("Le séquenceur de présentation n'est pas joignable.");
    },
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("Un listener est requis.");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: currentSnapshot,
    get localParticipantId() { return localParticipantId; },
    get localPermissions() { return [...localPermissions]; },
    get isCoordinator() { return coordinator; },
    get peerIds() { return mesh?.peerIds || []; },
    get presenterPeerIds() {
      return [...authorizations.entries()]
        .filter(([, authorization]) => authorization?.permissions?.includes("present"))
        .map(([peerId]) => peerId);
    },
    get connectedPeerIds() { return mesh?.connectedPeerIds || []; },
    async close() {
      if (closed) return;
      closed = true;
      mesh?.close();
      for (const channel of channels.values()) {
        try { channel.close(); } catch {}
      }
      channels.clear();
      authorizations.clear();
      pendingPromotions.clear();
      listeners.clear();
      try { signaling.close?.(); } catch {}
      session = null;
      remoteSnapshot = null;
    }
  });
}
