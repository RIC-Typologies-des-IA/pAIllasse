import * as Y from "yjs";
import { WEBRTC_PRESENCE_CAPABILITY } from "./protocol.js";

const PROTOCOL_VERSION = 1;
const MESSAGE_STATE_VECTOR = 1;
const MESSAGE_UPDATE = 2;
const MESSAGE_PRESENCE = 3;
const MAX_PRESENCE_BYTES = 4096;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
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
  if (bytes[1] !== MESSAGE_STATE_VECTOR && bytes[1] !== MESSAGE_UPDATE && bytes[1] !== MESSAGE_PRESENCE) {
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
  onError = () => {},
  onPresence = () => {}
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
  if (typeof onError !== "function" || typeof onPresence !== "function") {
    throw new TypeError("onError et onPresence doivent être des fonctions.");
  }

  const peers = new Map();
  const presences = new Map();
  let localPresence = null;
  let closed = false;

  function normalizePresence(value) {
    if (value === null) return null;
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        value.kind !== "text-selection" || typeof value.blockId !== "string" ||
        !value.blockId.trim() || value.blockId.length > 256 ||
        !Array.isArray(value.start) || !Array.isArray(value.end) ||
        value.start.length > 64 || value.end.length > 64 ||
        [...value.start, ...value.end].some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new TypeError("Présence collaborative invalide.");
    }
    const normalized = {
      kind: "text-selection", blockId: value.blockId,
      start: [...value.start], end: [...value.end]
    };
    if (typeof value.displayName === "string" && value.displayName.trim()) {
      normalized.displayName = value.displayName.trim().slice(0, 80);
    }
    if (encoder.encode(JSON.stringify(normalized)).byteLength > MAX_PRESENCE_BYTES) {
      throw new RangeError("Message de présence trop volumineux.");
    }
    return normalized;
  }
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
      const peer = {
        channel, permissions: remoteRights,
        presenceEnabled: Array.isArray(context.capabilities) && context.capabilities.includes(WEBRTC_PRESENCE_CAPABILITY)
      };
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
        if (presences.delete(peerId)) {
          try { onPresence({ peerId, presence: null }); } catch {}
        }
        if (close && channel.readyState !== "closed") {
          try { channel.close(); } catch {}
        }
      };
      const onOpen = () => {
        sendStateVector();
        if (localPresence !== null) {
          try { send(MESSAGE_PRESENCE, encoder.encode(JSON.stringify(localPresence))); }
          catch (error) { report(error); }
        }
      };
      const onClose = () => detach();
      const onChannelError = event => report(event?.error || new Error("Erreur du canal WebRTC."));
      const onMessage = event => {
        void (async () => {
          const frame = decodeFrame(await messageBytes(event.data), maxMessageBytes);
          if (frame.type === MESSAGE_PRESENCE) {
            if (!peer.presenceEnabled || !peer.permissions.has("read")) return;
            if (frame.payload.byteLength > MAX_PRESENCE_BYTES) {
              throw new RangeError("Message de présence trop volumineux.");
            }
            const presence = normalizePresence(JSON.parse(decoder.decode(frame.payload)));
            if (presence === null) presences.delete(peerId);
            else presences.set(peerId, presence);
            try { onPresence({ peerId, presence }); } catch {}
            return;
          }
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
    get peerPresence() { return [...presences.entries()].map(([peerId, presence]) => ({
      peerId, presence: { ...presence, start: [...presence.start], end: [...presence.end] }
    })); },
    publishPresence(value) {
      if (closed) throw new Error("Le hub collaboratif est fermé.");
      if (!localRights.has("read")) throw new Error("La permission read est requise pour publier sa présence.");
      const presence = normalizePresence(value);
      localPresence = presence;
      const payload = encoder.encode(JSON.stringify(presence));
      let delivered = 0;
      for (const [peerId, peer] of peers) {
        if (!peer.presenceEnabled || !peer.permissions.has("read") || peer.channel.readyState !== "open") continue;
        if (peer.channel.bufferedAmount > 64 * 1024) continue;
        try {
          peer.channel.send(encodeFrame(MESSAGE_PRESENCE, payload, maxMessageBytes));
          delivered++;
        } catch (error) { try { onError(error, peerId); } catch {} }
      }
      return delivered;
    },
    close() {
      if (closed) return;
      closed = true;
      doc.off("update", onDocumentUpdate);
      presences.clear();
      localPresence = null;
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
