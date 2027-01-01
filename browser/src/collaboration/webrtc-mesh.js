import { WEBRTC_SYNC_CAPABILITY, WEBRTC_PRESENCE_CAPABILITY } from "./protocol.js";
const PUBLIC_KEY_PATTERN = /^[0-9a-f]{64}$/i;

function randomId() {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis pour les sessions WebRTC.");
  }
  return globalThis.crypto.randomUUID();
}

function validDescription(value, type) {
  return value && value.type === type && typeof value.sdp === "string" &&
    value.sdp.length > 0 && value.sdp.length <= 64 * 1024;
}

function validConnectionId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function validCandidate(value) {
  return value && typeof value === "object" &&
    typeof value.candidate === "string" && value.candidate.length <= 4096;
}

function serializeDescription(description) {
  return typeof description?.toJSON === "function"
    ? description.toJSON()
    : { type: description.type, sdp: description.sdp };
}

function normalizeIceServers(iceServers) {
  if (!Array.isArray(iceServers) || iceServers.length > 16) {
    throw new TypeError("La liste des serveurs ICE doit être un tableau de 0 à 16 éléments.");
  }
  return iceServers.map(server => {
    if (!server || typeof server !== "object" || server.urls === undefined) {
      throw new TypeError("Configuration de serveur ICE invalide.");
    }
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (!urls.length || urls.some(url => typeof url !== "string" ||
        !/^(stun|stuns|turn|turns):/i.test(url))) {
      throw new TypeError("Les URL ICE doivent utiliser stun:, stuns:, turn: ou turns:.");
    }
    return { ...server, urls: Array.isArray(server.urls) ? [...server.urls] : server.urls };
  });
}

/**
 * Negotiate one WebRTC DataChannel per authorized peer using an encrypted
 * Nostr signaling session. The lower ephemeral pubkey is the sole offerer.
 */
export function createWebRtcMesh({
  signaling,
  iceServers = [],
  authorizePeer,
  projectId = null,
  identityProofProvider = null,
  accessGrant = null,
  onDataChannel = () => {},
  onPeerState = () => {},
  onError = () => {},
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  helloIntervalMs = 5000,
  connectionTimeoutMs = 30000,
  dataChannels = [{ label: "paillasse-sync-v1", ordered: true }],
  capabilities = [WEBRTC_SYNC_CAPABILITY, WEBRTC_PRESENCE_CAPABILITY]
} = {}) {
  if (!signaling || typeof signaling.send !== "function" ||
      typeof signaling.subscribe !== "function" ||
      typeof signaling.publicKey !== "string" ||
      !PUBLIC_KEY_PATTERN.test(signaling.publicKey)) {
    throw new TypeError("Une session de signalisation Nostr active est requise.");
  }
  if (typeof authorizePeer !== "function") {
    throw new TypeError("authorizePeer est obligatoire ; les pairs sont refusés par défaut.");
  }
  if (identityProofProvider !== null && typeof identityProofProvider !== "function") {
    throw new TypeError("identityProofProvider doit être une fonction.");
  }
  if (identityProofProvider && (typeof projectId !== "string" || !projectId ||
      typeof signaling.sessionId !== "string" || !signaling.sessionId)) {
    throw new TypeError("projectId et sessionId sont requis pour une preuve d'identité durable.");
  }
  if (accessGrant !== null && typeof accessGrant !== "function" && typeof accessGrant !== "object") {
    throw new TypeError("accessGrant doit être un objet signé ou une fonction.");
  }
  if (typeof onDataChannel !== "function" || typeof onPeerState !== "function" ||
      typeof onError !== "function") {
    throw new TypeError("Les callbacks WebRTC doivent être des fonctions.");
  }
  if (!Array.isArray(capabilities) || capabilities.length === 0 || capabilities.length > 16 ||
      Array.from(capabilities).some(capability => typeof capability !== "string" || !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(capability)) ||
      new Set(capabilities).size !== capabilities.length) throw new TypeError("Les capacités WebRTC annoncées sont invalides.");
  const localCapabilities = Object.freeze([...capabilities]);
  if (!Array.isArray(dataChannels) || dataChannels.length === 0 || dataChannels.length > 8 ||
      Array.from(dataChannels).some(channel => !channel || typeof channel.label !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(channel.label) ||
        (channel.ordered !== undefined && typeof channel.ordered !== "boolean")) ||
      new Set(dataChannels.map(channel => channel.label)).size !== dataChannels.length) throw new TypeError("La configuration des canaux WebRTC est invalide.");
  const channelSpecs = dataChannels.map(channel => Object.freeze({ label: channel.label, ordered: channel.ordered !== false }));
  if (typeof RTCPeerConnectionImpl !== "function") {
    throw new Error("RTCPeerConnection n'est pas disponible dans cet environnement.");
  }
  if (!Number.isSafeInteger(helloIntervalMs) || helloIntervalMs < 1000 || helloIntervalMs > 60000 ||
      !Number.isSafeInteger(connectionTimeoutMs) || connectionTimeoutMs < 5000 || connectionTimeoutMs > 120000) {
    throw new TypeError("Délais de découverte ou de connexion WebRTC invalides.");
  }

  const localPeerId = signaling.publicKey;
  const iceConfiguration = normalizeIceServers(iceServers);
  const peers = new Map();
  const pendingCandidates = new Map();
  const pendingAuthorizations = new Map();
  const deniedUntil = new Map();
  let unsubscribe = null;
  let helloTimer = null;
  let started = false;
  let closed = false;
  let localIdentityProof = null;
  let localAccessGrant = null;

  function report(error, peerId = null) {
    try { onError(error, peerId); } catch {}
  }

  function notify(peerId, state, details = {}) {
    try { onPeerState({ peerId, state, ...details }); } catch {}
  }

  async function sendSignal(type, payload, peerId = null) {
    try {
      await signaling.send(type, payload, peerId ? { to: peerId } : {});
      return true;
    } catch (error) {
      report(error, peerId);
      return false;
    }
  }

  function candidateKey(peerId, connectionId) {
    return peerId + ":" + connectionId;
  }

  function queueCandidate(peerId, connectionId, candidate) {
    const key = candidateKey(peerId, connectionId);
    const queued = pendingCandidates.get(key) || [];
    if (queued.length >= 64) {
      report(new Error("Trop de candidats ICE en attente."), peerId);
      return;
    }
    queued.push(candidate);
    pendingCandidates.set(key, queued);
  }

  function takeQueuedCandidates(peerId, connectionId) {
    const key = candidateKey(peerId, connectionId);
    const queued = pendingCandidates.get(key) || [];
    pendingCandidates.delete(key);
    return queued;
  }

  async function ensurePeer(peerId, envelope) {
    const existing = peers.get(peerId);
    if (existing) return existing;
    const pending = pendingAuthorizations.get(peerId);
    if (pending) return pending;
    const deniedExpiry = deniedUntil.get(peerId) || 0;
    if (deniedExpiry > Date.now()) return null;

    const authorization = (async () => {
      let decision;
      try {
        decision = await authorizePeer({
          peerId,
          context: {
            source: "nostr-signaling",
            messageType: envelope.type,
            signalingSessionId: envelope.sessionId,
            identityProof: envelope.payload?.identityProof ?? null,
            accessGrant: envelope.payload?.accessGrant ?? null
          }
        });
      } catch (error) {
        report(error, peerId);
        deniedUntil.set(peerId, Date.now() + 60000);
        notify(peerId, "denied");
        return null;
      }
      if (decision?.allowed !== true) {
        deniedUntil.set(peerId, Date.now() + 60000);
        notify(peerId, "denied");
        return null;
      }
      const peer = {
        peerId,
        authorization: decision,
        capabilities: new Set(Array.isArray(envelope.payload?.capabilities) ? envelope.payload.capabilities.filter(value => typeof value === "string" && value.length <= 100) : []),
        connectionId: null,
        role: null,
        pc: null,
        dataChannels: new Map(),
        offerPromise: null,
        answerPromise: null,
        remoteDescriptionSet: false,
        localDescriptionSent: false,
        pendingLocalCandidates: [],
        pendingRemoteCandidates: [],
        connectionTimer: null,
        closed: false
      };
      peers.set(peerId, peer);
      notify(peerId, "authorized", { authorization: decision });
      return peer;
    })();

    pendingAuthorizations.set(peerId, authorization);
    try { return await authorization; }
    finally { pendingAuthorizations.delete(peerId); }
  }

  async function attachDataChannel(peer, channel) {
    if (peer.closed) throw new Error("La connexion pair-à-pair est fermée.");
    if (!channel || typeof channel.addEventListener !== "function" || typeof channel.removeEventListener !== "function" ||
        typeof channel.send !== "function" || typeof channel.close !== "function") throw new TypeError("RTCDataChannel invalide.");
    const label = typeof channel.label === "string" ? channel.label : "";
    if (!channelSpecs.some(specification => specification.label === label)) throw new Error("Canal de données non déclaré : " + label + ".");
    if (peer.dataChannels.has(label)) {
      if (peer.dataChannels.get(label).channel === channel) return;
      throw new Error("Un canal " + label + " est déjà associé à ce pair.");
    }
    peer.dataChannels.set(label, { channel, cleanup: null });
    try {
      const cleanup = await onDataChannel({ peerId: peer.peerId, channel, label, connection: peer.pc,
        connectionId: peer.connectionId, role: peer.role, authorization: peer.authorization, capabilities: [...peer.capabilities] });
      if (peer.closed) { if (typeof cleanup === "function") cleanup(); channel.close(); return; }
      if (typeof cleanup === "function") peer.dataChannels.get(label).cleanup = cleanup;
      channel.addEventListener("open", () => notify(peer.peerId, "datachannel-open", { connectionId: peer.connectionId, label, capabilities: [...peer.capabilities] }));
      channel.addEventListener("close", () => notify(peer.peerId, "datachannel-closed", { connectionId: peer.connectionId, label }));
      if (channel.readyState === "open") notify(peer.peerId, "datachannel-open", { connectionId: peer.connectionId, label, capabilities: [...peer.capabilities] });
    } catch (error) { peer.dataChannels.delete(label); try { channel.close(); } catch {} throw error; }
  }

  async function flushLocalCandidates(peer) {
    const candidates = peer.pendingLocalCandidates.splice(0);
    for (const candidate of candidates) {
      await sendSignal("ice", { connectionId: peer.connectionId, candidate }, peer.peerId);
    }
  }

  async function flushRemoteCandidates(peer) {
    if (!peer.pc || !peer.remoteDescriptionSet) return;
    const candidates = peer.pendingRemoteCandidates.splice(0);
    for (const candidate of candidates) {
      try { await peer.pc.addIceCandidate(candidate); }
      catch (error) { report(error, peer.peerId); }
    }
  }

  function createPeerConnection(peer, role) {
    const pc = new RTCPeerConnectionImpl({ iceServers: iceConfiguration });
    peer.pc = pc;
    peer.role = role;
    peer.remoteDescriptionSet = false;
    peer.localDescriptionSent = false;

    pc.addEventListener("icecandidate", event => {
      if (!event.candidate || peer.closed) return;
      const candidate = typeof event.candidate.toJSON === "function"
        ? event.candidate.toJSON()
        : event.candidate;
      if (peer.localDescriptionSent) {
        void sendSignal("ice", { connectionId: peer.connectionId, candidate }, peer.peerId);
      } else {
        peer.pendingLocalCandidates.push(candidate);
      }
    });

    pc.addEventListener("connectionstatechange", () => {
      if (peer.closed) return;
      const state = pc.connectionState;
      notify(peer.peerId, state, { connectionId: peer.connectionId });
      if (state === "connected") {
        if (peer.connectionTimer !== null) clearTimeout(peer.connectionTimer);
        peer.connectionTimer = null;
      } else if (state === "failed") {
        void closePeer(peer.peerId, "connection-failed");
      }
    });

    if (role === "answerer") pc.addEventListener("datachannel", event => {
      notify(peer.peerId, "datachannel-received", { connectionId: peer.connectionId, label: event.channel?.label || null });
      void attachDataChannel(peer, event.channel).catch(error => { report(error, peer.peerId); void closePeer(peer.peerId, "datachannel-attach-failed"); });
    });

    peer.connectionTimer = setTimeout(() => {
      if (!peer.closed && pc.connectionState !== "connected") {
        void closePeer(peer.peerId, "connection-timeout");
      }
    }, connectionTimeoutMs);
    return pc;
  }

  function closePeerInternal(peerId, reason = "closed") {
    const peer = peers.get(peerId);
    if (!peer) return false;
    peers.delete(peerId);
    peer.closed = true;
    if (peer.connectionTimer !== null) clearTimeout(peer.connectionTimer);
    for (const key of pendingCandidates.keys()) {
      if (key.startsWith(peerId + ":")) pendingCandidates.delete(key);
    }
    for (const { channel, cleanup } of peer.dataChannels.values()) {
      try { cleanup?.(); } catch (error) { report(error, peerId); }
      try { channel.close(); } catch {}
    }
    peer.dataChannels.clear();
    try { peer.pc?.close(); } catch {}
    notify(peerId, "closed", { reason, connectionId: peer.connectionId });
    return true;
  }

  async function closePeer(peerId, reason = "closed") {
    const peer = peers.get(peerId);
    if (!peer) return false;
    if (peer.connectionId) {
      await sendSignal("bye", { connectionId: peer.connectionId, reason }, peerId);
    }
    return closePeerInternal(peerId, reason);
  }

  async function createOffer(peer) {
    if (peer.offerPromise) return peer.offerPromise;
    if (peer.pc || peer.closed) return;
    peer.offerPromise = (async () => {
      peer.connectionId = randomId();
      const pc = createPeerConnection(peer, "offerer");
      for (const specification of channelSpecs) {
        const channel = pc.createDataChannel(specification.label, { ordered: specification.ordered });
        await attachDataChannel(peer, channel);
      }
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const accessPayload = await refreshLocalAccessPayload();
      const sent = await sendSignal("offer", {
        connectionId: peer.connectionId,
        description: serializeDescription(pc.localDescription),
        capabilities: localCapabilities,
        ...accessPayload
      }, peer.peerId);
      if (!sent) throw new Error("Impossible de publier l'offre WebRTC.");
      peer.localDescriptionSent = true;
      await flushLocalCandidates(peer);
      notify(peer.peerId, "offer-sent", {
        connectionId: peer.connectionId,
        sdpHasApplication: pc.localDescription.sdp.includes("m=application"),
        sdpHasSctpPort: pc.localDescription.sdp.includes("sctp-port")
      });
    })().catch(error => {
      report(error, peer.peerId);
      closePeerInternal(peer.peerId, "offer-failed");
    });
    return peer.offerPromise;
  }

  async function handleHello(envelope) {
    const peerId = envelope.from;
    const payload = envelope.payload;
    if (!payload || payload.protocolVersion !== 1 ||
        !Array.isArray(payload.capabilities) || payload.capabilities.length > 32 ||
        !payload.capabilities.some(capability => localCapabilities.includes(capability))) return;
    const peer = await ensurePeer(peerId, envelope);
    if (!peer) return;
    for (const capability of payload.capabilities) {
      if (typeof capability === "string" && capability.length <= 100) peer.capabilities.add(capability);
    }
    if (peer.pc || localPeerId >= peerId) return;
    await createOffer(peer);
  }

  async function handleOffer(envelope) {
    const peerId = envelope.from;
    notify(peerId, "offer-received");
    const payload = envelope.payload;
    if (localPeerId < peerId) {
      notify(peerId, "offer-ignored", { reason: "deterministic-offerer-is-local" });
      return;
    }
    if (!validConnectionId(payload?.connectionId)) {
      notify(peerId, "offer-ignored", { reason: "invalid-connection-id" });
      return;
    }
    if (!validDescription(payload?.description, "offer")) {
      notify(peerId, "offer-ignored", { reason: "invalid-sdp-offer" });
      return;
    }
    const peer = await ensurePeer(peerId, envelope);
    if (!peer) return;
    if (Array.isArray(payload.capabilities)) {
      for (const capability of payload.capabilities) if (typeof capability === "string" && capability.length <= 100) peer.capabilities.add(capability);
    }
    if (![...peer.capabilities].some(capability => localCapabilities.includes(capability))) {
      closePeerInternal(peerId, "incompatible-capabilities");
      return;
    }
    if (peer.answerPromise) return peer.answerPromise;
    if (peer.pc) {
      notify(peerId, "offer-ignored", { reason: "peer-connection-already-active" });
      return;
    }

    peer.connectionId = payload.connectionId;
    peer.pendingRemoteCandidates.push(...takeQueuedCandidates(peerId, peer.connectionId));
    peer.answerPromise = (async () => {
      const pc = createPeerConnection(peer, "answerer");
      await pc.setRemoteDescription(payload.description);
      peer.remoteDescriptionSet = true;
      notify(peerId, "remote-description-set", {
        connectionId: peer.connectionId,
        sdpHasApplication: payload.description.sdp.includes("m=application"),
        sdpHasSctpPort: payload.description.sdp.includes("sctp-port")
      });
      await flushRemoteCandidates(peer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const sent = await sendSignal("answer", {
        connectionId: peer.connectionId,
        description: serializeDescription(pc.localDescription)
      }, peerId);
      if (!sent) throw new Error("Impossible de publier la réponse WebRTC.");
      peer.localDescriptionSent = true;
      await flushLocalCandidates(peer);
      notify(peerId, "answer-sent", { connectionId: peer.connectionId });
    })().catch(error => {
      report(error, peerId);
      closePeerInternal(peerId, "answer-failed");
    }).finally(() => { peer.answerPromise = null; });
    return peer.answerPromise;
  }

  async function handleAnswer(envelope) {
    const peerId = envelope.from;
    const peer = peers.get(peerId);
    const payload = envelope.payload;
    if (!peer || peer.role !== "offerer" || !peer.pc ||
        payload?.connectionId !== peer.connectionId ||
        !validDescription(payload?.description, "answer") ||
        peer.remoteDescriptionSet) return;
    try {
      await peer.pc.setRemoteDescription(payload.description);
      peer.remoteDescriptionSet = true;
      await flushRemoteCandidates(peer);
    } catch (error) {
      report(error, peerId);
      await closePeer(peerId, "invalid-answer");
    }
  }

  async function handleIce(envelope) {
    const peerId = envelope.from;
    const payload = envelope.payload;
    if (!validConnectionId(payload?.connectionId) || !validCandidate(payload?.candidate)) return;
    const peer = peers.get(peerId);
    if (!peer) {
      queueCandidate(peerId, payload.connectionId, payload.candidate);
      return;
    }
    if (peer.connectionId && peer.connectionId !== payload.connectionId) return;
    if (!peer.connectionId) {
      queueCandidate(peerId, payload.connectionId, payload.candidate);
      return;
    }
    if (!peer.pc || !peer.remoteDescriptionSet) {
      peer.pendingRemoteCandidates.push(payload.candidate);
      return;
    }
    try { await peer.pc.addIceCandidate(payload.candidate); }
    catch (error) { report(error, peerId); }
  }

  async function handleMessage(envelope) {
    if (closed || !envelope || typeof envelope.from !== "string" ||
        !PUBLIC_KEY_PATTERN.test(envelope.from) || envelope.from === localPeerId) return;
    notify(envelope.from, "signal-received", { type: envelope.type });
    try {
      switch (envelope.type) {
        case "hello": return await handleHello(envelope);
        case "offer": return await handleOffer(envelope);
        case "answer": return await handleAnswer(envelope);
        case "ice": return await handleIce(envelope);
        case "bye": {
          const peer = peers.get(envelope.from);
          if (peer && (!peer.connectionId ||
              peer.connectionId === envelope.payload?.connectionId)) {
            closePeerInternal(envelope.from, envelope.payload?.reason || "remote-closed");
          }
          return;
        }
        default: return;
      }
    } catch (error) {
      report(error, envelope.from);
    }
  }

  async function refreshLocalAccessPayload() {
    if (identityProofProvider) {
      localIdentityProof = await identityProofProvider({
        projectId,
        sessionPublicKey: localPeerId,
        signalingSessionId: signaling.sessionId
      });
      if (!localIdentityProof?.signature || !localIdentityProof?.identityPublicKey) {
        throw new Error("Preuve d’identité signée absente.");
      }
    }
    localAccessGrant = typeof accessGrant === "function" ? await accessGrant() : accessGrant;
    return { identityProof: localIdentityProof, accessGrant: localAccessGrant };
  }

  async function sendHello() {
    const accessPayload = await refreshLocalAccessPayload();
    return signaling.send("hello", {
      protocolVersion: 1,
      capabilities: localCapabilities,
      ...accessPayload
    });
  }

  async function startDiscovery() {
    if (closed) throw new Error("Le maillage WebRTC est fermé.");
    if (helloTimer !== null) return false;
    helloTimer = setInterval(() => { void sendHello().catch(error => report(error)); }, helloIntervalMs);
    try { await sendHello(); } catch (error) { report(error); }
    return true;
  }

  function stopDiscovery() {
    if (helloTimer !== null) clearInterval(helloTimer);
    helloTimer = null;
  }

  return {
    async start() {
      if (closed) throw new Error("Le maillage WebRTC est fermé.");
      if (started) return;
      unsubscribe = signaling.subscribe(listener => handleMessage(listener));
      started = true;
      await startDiscovery();
    },
    closePeer,
    startDiscovery,
    stopDiscovery,
    get peerIds() { return [...peers.keys()]; },
    get connectedPeerIds() {
      return [...peers.values()]
        .filter(peer => peer.pc?.connectionState === "connected")
        .map(peer => peer.peerId);
    },
    close() {
      if (closed) return;
      for (const peerId of [...peers.keys()]) closePeerInternal(peerId, "mesh-closed");
      closed = true;
      stopDiscovery();
      try { unsubscribe?.(); } catch {}
      unsubscribe = null;
      pendingCandidates.clear();
      pendingAuthorizations.clear();
      deniedUntil.clear();
    }
  };
}
