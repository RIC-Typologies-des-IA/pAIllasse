export async function resolveIceServers(configuration = [], resolveCredential = null) {
  const resolved = [];
  for (const server of configuration) {
    const urls = Array.isArray(server.urls) ? [...server.urls] : [server.urls];
    const entry = { urls };
    if (server.username) entry.username = server.username;
    if (server.credentialRef) {
      if (typeof resolveCredential !== "function") throw new Error("Un résolveur de secrets est requis pour " + server.credentialRef);
      const secret = await resolveCredential(server.credentialRef);
      const credential = typeof secret === "string" ? secret : secret?.credential;
      if (!credential) throw new Error("Identifiants TURN indisponibles pour " + server.credentialRef);
      entry.credential = credential;
      if (!entry.username && secret?.username) entry.username = secret.username;
    }
    resolved.push(entry);
  }
  return resolved;
}

function messageSize(data) {
  if (typeof data === "string") return new TextEncoder().encode(data).length;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  if (typeof Blob !== "undefined" && data instanceof Blob) return data.size;
  throw new TypeError("Type de message WebRTC non pris en charge.");
}

export function createWebRTCConnection({
  iceServers = [],
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  initiator = false,
  dataChannelLabel = "paillasse-sync-v1",
  maxMessageBytes = 64 * 1024,
  maxBufferedAmount = 1024 * 1024,
  onSignal = () => {},
  onMessage = () => {},
  onOpen = () => {},
  onClose = () => {},
  onStateChange = () => {},
  onError = () => {}
} = {}) {
  if (typeof RTCPeerConnectionImpl !== "function") throw new Error("WebRTC n'est pas disponible dans cet environnement.");
  const peer = new RTCPeerConnectionImpl({ iceServers });
  let channel = null, closed = false, closeNotified = false, remoteDescriptionSet = false;
  const pendingCandidates = [];

  const reportError = error => {
    try { onError(error); } catch { /* callback isolé */ }
  };
  const notifyClose = () => {
    if (closeNotified) return;
    closeNotified = true;
    try { onClose(); } catch (error) { reportError(error); }
  };
  const emitSignal = signal => {
    try { Promise.resolve(onSignal(signal)).catch(reportError); } catch (error) { reportError(error); }
  };
  const attachChannel = value => {
    if (channel && channel !== value) {
      value.close();
      return;
    }
    channel = value;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = Math.floor(maxBufferedAmount / 2);
    channel.onopen = () => { try { onOpen(); } catch (error) { reportError(error); } };
    channel.onmessage = event => { try { onMessage(event.data); } catch (error) { reportError(error); } };
    channel.onerror = reportError;
    channel.onclose = notifyClose;
  };
  const flushCandidates = async () => {
    while (pendingCandidates.length) await peer.addIceCandidate(pendingCandidates.shift());
  };

  if (initiator) attachChannel(peer.createDataChannel(dataChannelLabel, { ordered: true }));
  else peer.ondatachannel = event => attachChannel(event.channel);

  peer.onicecandidate = event => {
    if (event.candidate) emitSignal({ type: "ice-candidate", candidate: event.candidate.toJSON?.() || event.candidate });
  };
  peer.onconnectionstatechange = () => {
    try { onStateChange(peer.connectionState); } catch (error) { reportError(error); }
    if (peer.connectionState === "failed" || peer.connectionState === "closed") notifyClose();
  };
  peer.oniceconnectionstatechange = () => { try { onStateChange(peer.iceConnectionState); } catch (error) { reportError(error); } };

  return {
    peerConnection: peer,
    get dataChannel() { return channel; },
    get connectionState() { return peer.connectionState; },
    async createOffer() {
      if (!initiator) throw new Error("Seul le pair initiateur peut créer l'offre.");
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      return peer.localDescription;
    },
    async acceptOffer(offer) {
      if (initiator) throw new Error("Le pair initiateur ne peut pas accepter une offre.");
      await peer.setRemoteDescription(offer);
      remoteDescriptionSet = true;
      await flushCandidates();
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      return peer.localDescription;
    },
    async acceptAnswer(answer) {
      if (!initiator) throw new Error("Seul le pair initiateur peut accepter la réponse.");
      await peer.setRemoteDescription(answer);
      remoteDescriptionSet = true;
      await flushCandidates();
      return peer.remoteDescription;
    },
    async addIceCandidate(candidate) {
      if (!candidate) return;
      if (!remoteDescriptionSet) pendingCandidates.push(candidate);
      else await peer.addIceCandidate(candidate);
    },
    send(data) {
      if (closed || !channel || channel.readyState !== "open") throw new Error("Canal de données WebRTC non ouvert.");
      if (messageSize(data) > maxMessageBytes) throw new Error("Message WebRTC trop volumineux.");
      if (channel.bufferedAmount > maxBufferedAmount) throw new Error("Canal WebRTC saturé ; réessayer après drainage.");
      channel.send(data);
    },
    close() {
      if (closed) return;
      closed = true;
      if (channel && channel.readyState !== "closed") channel.close();
      peer.close();
      notifyClose();
    }
  };
}
