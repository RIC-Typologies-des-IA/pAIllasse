import * as Y from "yjs";

const PROTOCOL_VERSION = 1;
const MESSAGE_STATE_VECTOR = 1;
const MESSAGE_UPDATE = 2;
const DEFAULT_MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
const ACCESS_PERMISSIONS = new Set(["read", "write"]);

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError("Le canal collaboratif doit transporter des messages binaires.");
}

async function messageBytes(value) {
  if (typeof Blob !== "undefined" && value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  return asBytes(value);
}

function permissionSet(value, label) {
  if (!Array.isArray(value) || value.length === 0 ||
      value.some(permission => !ACCESS_PERMISSIONS.has(permission)) ||
      new Set(value).size !== value.length) {
    throw new TypeError(label + " doit contenir des permissions distinctes parmi read et write.");
  }
  return new Set(value);
}

function encodeFrame(type, payload, maxMessageBytes) {
  const bytes = asBytes(payload);
  if (bytes.byteLength + 2 > maxMessageBytes) {
    throw new Error("Message collaboratif supérieur à la limite du canal.");
  }
  const frame = new Uint8Array(bytes.byteLength + 2);
  frame[0] = PROTOCOL_VERSION;
  frame[1] = type;
  frame.set(bytes, 2);
  return frame;
}

function decodeFrame(value, maxMessageBytes) {
  const bytes = asBytes(value);
  if (bytes.byteLength < 2 || bytes.byteLength > maxMessageBytes) {
    throw new Error("Trame collaborative de taille invalide.");
  }
  if (bytes[0] !== PROTOCOL_VERSION) throw new Error("Version du protocole collaboratif non prise en charge.");
  if (bytes[1] !== MESSAGE_STATE_VECTOR && bytes[1] !== MESSAGE_UPDATE) {
    throw new Error("Type de message collaboratif inconnu.");
  }
  return { type: bytes[1], payload: bytes.subarray(2) };
}

/**
 * Synchronize a Yjs document over already-negotiated RTCDataChannels.
 * Access is deny-by-default: local rights and each remote peer's grant are explicit.
 */
export function createPeerSyncHub({
  doc,
  localPermissions,
  authorizePeer,
  maxMessageBytes = DEFAULT_MAX_MESSAGE_BYTES,
  onError = () => {}
} = {}) {
  if (!doc || typeof doc.on !== "function" || typeof doc.off !== "function" ||
      typeof doc.getText !== "function") {
    throw new TypeError("Un document Yjs valide est requis.");
  }
  const localRights = permissionSet(localPermissions, "localPermissions");
  if (typeof authorizePeer !== "function") {
    throw new TypeError("authorizePeer est obligatoire ; aucun pair n'est autorisé par défaut.");
  }
  if (!Number.isSafeInteger(maxMessageBytes) || maxMessageBytes < 1024 ||
      maxMessageBytes > DEFAULT_MAX_MESSAGE_BYTES) {
    throw new TypeError("Limite de message collaborative invalide.");
  }
  if (typeof onError !== "function") throw new TypeError("onError doit être une fonction.");

  const peers = new Map();
  let closed = false;
  const hub = {
    async attachDataChannel(peerId, channel, context = {}) {
      if (closed) throw new Error("Le hub collaboratif est fermé.");
      if (typeof peerId !== "string" || !peerId.trim() || peerId.length > 256) {
        throw new TypeError("Identifiant de pair invalide.");
      }
      if (!context || typeof context !== "object" || Array.isArray(context)) {
        throw new TypeError("Le contexte d'autorisation doit être un objet.");
      }
      if (!channel || typeof channel.send !== "function" ||
          typeof channel.addEventListener !== "function" ||
          typeof channel.removeEventListener !== "function") {
        throw new TypeError("Un RTCDataChannel compatible est requis.");
      }
      if (channel.readyState === "closing" || channel.readyState === "closed") {
        throw new Error("Le canal de données est déjà fermé.");
      }
      if (peers.has(peerId)) throw new Error("Ce pair possède déjà un canal actif.");

      let decision;
      try {
        decision = await authorizePeer({ peerId, context });
      } catch (error) {
        try { channel.close(); } catch {}
        throw error;
      }
      if (decision?.allowed !== true) {
        try { channel.close(); } catch {}
        throw new Error("Accès collaboratif refusé pour ce pair.");
      }
      let remoteRights;
      try { remoteRights = permissionSet(decision.permissions, "permissions du pair"); }
      catch (error) {
        try { channel.close(); } catch {}
        throw error;
      }
      if (channel.readyState === "closing" || channel.readyState === "closed") {
        throw new Error("Le canal de données a été fermé pendant l'autorisation.");
      }

      channel.binaryType = "arraybuffer";
      const peer = { channel, permissions: remoteRights };
      const send = (type, payload) => {
        if (channel.readyState !== "open") return false;
        channel.send(encodeFrame(type, payload, maxMessageBytes));
        return true;
      };
      const report = error => {
        try { onError(error, peerId); } catch {}
      };
      const sendStateVector = () => {
        if (!localRights.has("read")) return;
        try { send(MESSAGE_STATE_VECTOR, Y.encodeStateVector(doc)); }
        catch (error) { report(error); }
      };
      const detach = ({ close = false } = {}) => {
        if (!peers.has(peerId)) return;
        channel.removeEventListener("open", onOpen);
        channel.removeEventListener("message", onMessage);
        channel.removeEventListener("close", onClose);
        channel.removeEventListener("error", onChannelError);
        peers.delete(peerId);
        if (close && channel.readyState !== "closed") {
          try { channel.close(); } catch {}
        }
      };
      const onOpen = () => sendStateVector();
      const onClose = () => detach();
      const onChannelError = event => report(event?.error || new Error("Erreur du canal WebRTC."));
      const onMessage = event => {
        void (async () => {
          const frame = decodeFrame(await messageBytes(event.data), maxMessageBytes);
          if (frame.type === MESSAGE_STATE_VECTOR) {
            if (!localRights.has("write") || !peer.permissions.has("read")) return;
            const missing = Y.encodeStateAsUpdate(doc, frame.payload);
            if (missing.byteLength) send(MESSAGE_UPDATE, missing);
            return;
          }
          if (!frame.payload.byteLength) throw new Error("Mise à jour Yjs vide.");
          if (!peer.permissions.has("write")) {
            throw new Error("Ce pair ne possède pas le droit d'écriture sur ce projet.");
          }
          Y.applyUpdate(doc, frame.payload, { hub, peerId });
        })().catch(error => {
          report(error);
          detach({ close: true });
        });
      };

      peer.detach = detach;
      peers.set(peerId, peer);
      channel.addEventListener("open", onOpen);
      channel.addEventListener("message", onMessage);
      channel.addEventListener("close", onClose);
      channel.addEventListener("error", onChannelError);
      if (channel.readyState === "open") onOpen();
      return () => detach({ close: true });
    },
    revokePeer(peerId) {
      const peer = peers.get(peerId);
      if (!peer) return false;
      peer.detach({ close: true });
      return true;
    },
    get peerIds() { return [...peers.keys()]; },
    close() {
      if (closed) return;
      closed = true;
      doc.off("update", onDocumentUpdate);
      for (const peer of [...peers.values()]) peer.detach({ close: true });
    }
  };

  function onDocumentUpdate(update, origin) {
    if (!localRights.has("write")) return;
    const sourcePeerId = origin?.hub === hub ? origin.peerId : null;
    for (const [peerId, peer] of peers) {
      if (peerId === sourcePeerId || !peer.permissions.has("read") ||
          peer.channel.readyState !== "open") continue;
      try { peer.channel.send(encodeFrame(MESSAGE_UPDATE, update, maxMessageBytes)); }
      catch (error) { try { onError(error, peerId); } catch {} }
    }
  }

  doc.on("update", onDocumentUpdate);
  return hub;
}
