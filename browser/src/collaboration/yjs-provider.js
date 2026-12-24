import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness.js";

const MAGIC = 0x50;
const VERSION = 1;
const SYNC = 0;
const AWARENESS = 1;
const HEADER_SIZE = 23;
const DEFAULT_CHUNK_BYTES = 48 * 1024;
const DEFAULT_MAX_UPDATE_BYTES = 8 * 1024 * 1024;

function bytesToHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof Blob !== "undefined" && data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  throw new Error("Trame collaborative non binaire.");
}

export function createYjsProvider({
  doc,
  channel,
  awareness = null,
  user = null,
  chunkBytes = DEFAULT_CHUNK_BYTES,
  maxUpdateBytes = DEFAULT_MAX_UPDATE_BYTES,
  maxBufferedAmount = 1024 * 1024,
  canSendUpdate = () => true,
  canApplyUpdate = () => true,
  onError = () => {}
} = {}) {
  if (!(doc instanceof Y.Doc)) throw new Error("Un document Yjs est requis.");
  if (!channel || typeof channel.send !== "function" || typeof channel.addEventListener !== "function") throw new Error("Un canal de données WebRTC est requis.");
  if (!Number.isInteger(chunkBytes) || chunkBytes < 1024 || chunkBytes > 60 * 1024) throw new Error("Taille de fragment invalide.");
  const ownsAwareness = !awareness;
  awareness ||= new Awareness(doc);
  const origin = { provider: true };
  const pending = new Map();
  let closed = false;

  if (user) awareness.setLocalStateField("user", structuredClone(user));
  channel.binaryType = "arraybuffer";
  channel.bufferedAmountLowThreshold = Math.floor(maxBufferedAmount / 2);

  const reportError = error => {
    try { onError(error); } catch { /* callback isolé */ }
  };
  const waitForDrain = async () => {
    if ((channel.bufferedAmount || 0) <= maxBufferedAmount) return;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Le canal collaboratif ne se vide pas."));
      }, 10000);
      const onLow = () => {
        if ((channel.bufferedAmount || 0) <= maxBufferedAmount) {
          cleanup();
          resolve();
        }
      };
      const onClose = () => {
        cleanup();
        reject(new Error("Canal fermé pendant l'envoi."));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        channel.removeEventListener("bufferedamountlow", onLow);
        channel.removeEventListener("close", onClose);
      };
      channel.addEventListener("bufferedamountlow", onLow);
      channel.addEventListener("close", onClose);
      onLow();
    });
  };

  const sendPacket = async (type, payload) => {
    if (closed || channel.readyState !== "open") return false;
    const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    if (bytes.length > maxUpdateBytes) throw new Error("Mise à jour collaborative trop volumineuse.");
    const messageId = crypto.getRandomValues(new Uint8Array(16));
    const count = Math.max(1, Math.ceil(bytes.length / chunkBytes));
    if (count > 256) throw new Error("Nombre de fragments collaboratifs excessif.");
    for (let index = 0; index < count; index++) {
      await waitForDrain();
      if (closed || channel.readyState !== "open") return false;
      const chunk = bytes.subarray(index * chunkBytes, Math.min(bytes.length, (index + 1) * chunkBytes));
      const packet = new Uint8Array(HEADER_SIZE + chunk.length);
      packet[0] = MAGIC;
      packet[1] = VERSION;
      packet[2] = type;
      packet.set(messageId, 3);
      const view = new DataView(packet.buffer);
      view.setUint16(19, index);
      view.setUint16(21, count);
      packet.set(chunk, HEADER_SIZE);
      channel.send(packet);
    }
    return true;
  };

  const sendLocalAwareness = async () => {
    const state = awareness.getLocalState();
    if (!state) return;
    const update = encodeAwarenessUpdate(awareness, [doc.clientID]);
    await sendPacket(AWARENESS, update);
  };

  const onDocUpdate = (update, updateOrigin) => {
    if (updateOrigin !== origin && canSendUpdate()) void sendPacket(SYNC, update).catch(reportError);
  };
  const onAwarenessUpdate = ({ added, updated, removed }, updateOrigin) => {
    if (updateOrigin === origin) return;
    const clients = [...added, ...updated, ...removed];
    if (clients.length) void sendPacket(AWARENESS, encodeAwarenessUpdate(awareness, clients)).catch(reportError);
  };

  const handleMessage = async event => {
    try {
      const packet = await toBytes(event.data);
      if (packet.length < HEADER_SIZE || packet[0] !== MAGIC || packet[1] !== VERSION) return;
      const type = packet[2];
      if (type !== SYNC && type !== AWARENESS) return;
      const messageId = bytesToHex(packet.subarray(3, 19));
      const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
      const index = view.getUint16(19), count = view.getUint16(21);
      if (count < 1 || count > 256 || index >= count) return;
      const now = Date.now();
      for (const [id, value] of pending) if (now - value.createdAt > 60000) pending.delete(id);
      let state = pending.get(messageId);
      if (!state) {
        if (pending.size >= 32) pending.delete(pending.keys().next().value);
        state = { type, count, chunks: new Array(count), received: 0, totalBytes: 0, createdAt: now };
        pending.set(messageId, state);
      }
      if (state.type !== type || state.count !== count || state.chunks[index]) return;
      const chunk = packet.slice(HEADER_SIZE);
      state.totalBytes += chunk.length;
      if (state.totalBytes > maxUpdateBytes) {
        pending.delete(messageId);
        return;
      }
      state.chunks[index] = chunk;
      state.received++;
      if (state.received !== state.count) return;
      pending.delete(messageId);
      const update = new Uint8Array(state.totalBytes);
      let offset = 0;
      for (const part of state.chunks) {
        update.set(part, offset);
        offset += part.length;
      }
      if (type === SYNC) {
        if (canApplyUpdate()) Y.applyUpdate(doc, update, origin);
      } else applyAwarenessUpdate(awareness, update, origin);
    } catch (error) {
      reportError(error);
    }
  };

  const handleOpen = async () => {
    try {
      if (canSendUpdate()) await sendPacket(SYNC, Y.encodeStateAsUpdate(doc));
      await sendLocalAwareness();
    } catch (error) {
      reportError(error);
    }
  };
  const handleClose = () => {
    pending.clear();
  };

  doc.on("update", onDocUpdate);
  awareness.on("update", onAwarenessUpdate);
  channel.addEventListener("open", handleOpen);
  channel.addEventListener("message", handleMessage);
  channel.addEventListener("close", handleClose);
  if (channel.readyState === "open") void handleOpen();

  return {
    awareness,
    sendState: () => canSendUpdate() ? sendPacket(SYNC, Y.encodeStateAsUpdate(doc)) : Promise.resolve(false),
    sendAwareness: sendLocalAwareness,
    close() {
      if (closed) return;
      closed = true;
      doc.off("update", onDocUpdate);
      awareness.off("update", onAwarenessUpdate);
      channel.removeEventListener("open", handleOpen);
      channel.removeEventListener("message", handleMessage);
      channel.removeEventListener("close", handleClose);
      pending.clear();
      if (ownsAwareness) awareness.destroy();
    }
  };
}
