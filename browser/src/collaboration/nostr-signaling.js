import { SimplePool, useWebSocketImplementation } from "nostr-tools/pool";
import {
  finalizeEvent, generateSecretKey, getPublicKey, verifyEvent
} from "nostr-tools/pure";

// nostr-tools 2.x can queue a WebSocket.send() on its connection promise and
// execute it after the socket has entered CLOSING. A final CLOSE frame in that
// state is already moot; ignore it at the browser boundary instead of leaking
// an InvalidStateError into the application.
const NativeWebSocket = globalThis.WebSocket;
if (typeof NativeWebSocket === "function") {
  class ClosingSafeWebSocket extends NativeWebSocket {
    send(data) {
      if (this.readyState >= NativeWebSocket.CLOSING) return;
      return super.send(data);
    }
  }
  useWebSocketImplementation(ClosingSafeWebSocket);
}

export const NOSTR_SIGNAL_KIND = 20000;
export const NOSTR_SIGNAL_PROTOCOL = "paillasse-collaboration-v1";
export const MAX_SIGNAL_PAYLOAD_BYTES = 64 * 1024;
const MAX_EVENT_CONTENT_CHARS = 128 * 1024;
const MAX_SEEN_MESSAGES = 2048;
const MESSAGE_TYPES = new Set(["hello", "offer", "answer", "ice", "bye"]);
const HEX_PUBLIC_KEY = /^[0-9a-f]{64}$/i;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function requireCrypto() {
  if (!globalThis.crypto?.subtle || typeof globalThis.crypto.getRandomValues !== "function") {
    throw new Error("Web Crypto est requis pour la signalisation Nostr chiffrée.");
  }
}

function randomId() {
  if (typeof globalThis.crypto.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis.");
  }
  return globalThis.crypto.randomUUID();
}

function toHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value) {
  if (typeof value !== "string" || value.length > MAX_EVENT_CONTENT_CHARS) {
    throw new TypeError("Contenu Nostr chiffré invalide.");
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function normalizeRelays(relays) {
  if (!Array.isArray(relays) || relays.length === 0 || relays.length > 8) {
    throw new TypeError("Il faut déclarer entre un et huit relais Nostr.");
  }
  const normalized = [];
  for (const value of relays) {
    let url;
    try { url = new URL(value); }
    catch { throw new TypeError("URL de relais Nostr invalide."); }
    if (url.protocol !== "wss:" || url.username || url.password || url.hash) {
      throw new TypeError("Les relais Nostr doivent utiliser une URL WSS sans identifiants.");
    }
    const canonical = url.href.replace(/\/$/, "");
    if (!normalized.includes(canonical)) normalized.push(canonical);
  }
  if (!normalized.length) throw new TypeError("Aucun relais Nostr utilisable.");
  return normalized;
}

async function deriveRoom(inviteSecret, projectId, scope = "") {
  const scopeSuffix = scope ? ":" + scope : "";
  const hmacKey = await crypto.subtle.importKey(
    "raw", inviteSecret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const topicBytes = new Uint8Array(await crypto.subtle.sign(
    "HMAC", hmacKey, encoder.encode("pAIllasse/nostr-room/v1:" + projectId + scopeSuffix)
  ));

  const hkdfKey = await crypto.subtle.importKey("raw", inviteSecret, "HKDF", false, ["deriveKey"]);
  const salt = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(projectId)));
  const encryptionKey = await crypto.subtle.deriveKey({
    name: "HKDF",
    hash: "SHA-256",
    salt,
    info: encoder.encode("pAIllasse/nostr-signaling/aes-gcm/v1" + scopeSuffix)
  }, hkdfKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

  return { topic: toHex(topicBytes), encryptionKey };
}

async function encryptEnvelope(envelope, key, topic) {
  const plaintext = encoder.encode(JSON.stringify(envelope));
  if (plaintext.byteLength > MAX_SIGNAL_PAYLOAD_BYTES) {
    throw new RangeError("Le message de signalisation dépasse 64 Kio.");
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({
    name: "AES-GCM", iv, additionalData: encoder.encode(topic)
  }, key, plaintext));
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv);
  combined.set(ciphertext, iv.byteLength);
  return toBase64(combined);
}

async function decryptEnvelope(content, key, topic) {
  const combined = fromBase64(content);
  if (combined.byteLength < 12 + 16) throw new Error("Message de signalisation tronqué.");
  const iv = combined.subarray(0, 12);
  const ciphertext = combined.subarray(12);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM", iv, additionalData: encoder.encode(topic)
  }, key, ciphertext);
  return JSON.parse(decoder.decode(plaintext));
}

function validatePayload(payload) {
  let serialized;
  try { serialized = JSON.stringify(payload); }
  catch { throw new TypeError("Le payload de signalisation doit être sérialisable en JSON."); }
  if (typeof serialized !== "string" || encoder.encode(serialized).byteLength > MAX_SIGNAL_PAYLOAD_BYTES) {
    throw new RangeError("Le payload de signalisation dépasse 64 Kio.");
  }
  return serialized;
}

/**
 * Open an encrypted, ephemeral Nostr rendezvous room.
 * The invitation secret grants access to signaling only; it is not a project membership grant.
 */
export async function createNostrSignalingSession({
  relays,
  projectId,
  inviteSecret,
  pool: providedPool,
  secretKey: providedSecretKey,
  onMessage = () => {},
  onError = () => {},
  maxAgeSeconds = 300,
  readyTimeoutMs = 8000,
  publishTimeoutMs = 8000,
  scope = ""
} = {}) {
  requireCrypto();
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 256) {
    throw new TypeError("Un identifiant de projet valide est requis.");
  }
  if (typeof scope !== "string" || scope.length > 32 || (scope && !/^[a-z0-9][a-z0-9._-]*$/.test(scope))) {
    throw new TypeError("Portée de signalisation invalide.");
  }
  if (!(inviteSecret instanceof Uint8Array) || inviteSecret.byteLength !== 32) {
    throw new TypeError("Le secret d'invitation doit contenir exactement 32 octets.");
  }
  if (typeof onMessage !== "function" || typeof onError !== "function") {
    throw new TypeError("onMessage et onError doivent être des fonctions.");
  }
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 30 || maxAgeSeconds > 900) {
    throw new TypeError("Durée de validité des événements Nostr invalide.");
  }
  if (!Number.isSafeInteger(readyTimeoutMs) || readyTimeoutMs < 1000 || readyTimeoutMs > 30000 ||
      !Number.isSafeInteger(publishTimeoutMs) || publishTimeoutMs < 1000 || publishTimeoutMs > 30000) {
    throw new TypeError("Délai de signalisation invalide.");
  }

  const relayUrls = normalizeRelays(relays);
  const invitationSecret = inviteSecret.slice();
  const secretKey = providedSecretKey instanceof Uint8Array
    ? providedSecretKey.slice()
    : generateSecretKey();
  if (secretKey.byteLength !== 32) throw new TypeError("Clé secrète Nostr invalide.");

  const ownsPool = !providedPool;
  const pool = providedPool || new SimplePool({ enablePing: true, enableReconnect: true });
  if (typeof pool.subscribe !== "function" || typeof pool.publish !== "function") {
    invitationSecret.fill(0);
    secretKey.fill(0);
    throw new TypeError("Le pool Nostr doit fournir subscribe et publish.");
  }

  const publicKey = getPublicKey(secretKey);
  const sessionId = randomId();
  let room;
  try { room = await deriveRoom(invitationSecret, projectId, scope); }
  catch (error) { invitationSecret.fill(0); secretKey.fill(0); if (ownsPool) { try { pool.destroy(); } catch {} } throw error; }
  const { topic, encryptionKey } = room;
  const seenMessageIds = new Map();
  const messageListeners = new Set([onMessage]);
  let subscription = null;
  let closed = false;
  let activePublications = 0;
  let closeResourcesWhenIdle = false;
  let readySettled = false;
  let readyTimer = null;
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const report = error => {
    try { onError(error); } catch {}
  };
  const settleReady = error => {
    if (readySettled) return;
    readySettled = true;
    if (readyTimer !== null) clearTimeout(readyTimer);
    if (error) rejectReady(error);
    else resolveReady();
  };

  async function receiveEvent(event) {
    if (closed || !event || event.kind !== NOSTR_SIGNAL_KIND ||
        event.pubkey === publicKey || typeof event.content !== "string" ||
        event.content.length > MAX_EVENT_CONTENT_CHARS) return;
    if (!Array.isArray(event.tags) ||
        !event.tags.some(tag => Array.isArray(tag) && tag[0] === "d" && tag[1] === topic)) return;
    if (!Number.isSafeInteger(event.created_at) ||
        Math.abs(Math.floor(Date.now() / 1000) - event.created_at) > maxAgeSeconds) return;

    const recipients = event.tags.filter(tag => Array.isArray(tag) && tag[0] === "p");
    if (recipients.length && !recipients.some(tag => tag[1] === publicKey)) return;

    let verified = false;
    try { verified = verifyEvent(event); } catch {}
    if (!verified) return;

    let envelope;
    try { envelope = await decryptEnvelope(event.content, encryptionKey, topic); }
    catch { return; }

    if (!envelope || envelope.v !== 1 || envelope.room !== topic ||
        envelope.from !== event.pubkey || typeof envelope.sessionId !== "string" ||
        envelope.sessionId.length > 64 || typeof envelope.messageId !== "string" ||
        envelope.messageId.length > 64 || !MESSAGE_TYPES.has(envelope.type) ||
        !Number.isSafeInteger(envelope.sentAt) ||
        Math.abs(Math.floor(Date.now() / 1000) - envelope.sentAt) > maxAgeSeconds) return;
    if (envelope.to !== null && envelope.to !== publicKey) return;
    if (envelope.to && !recipients.some(tag => tag[1] === publicKey)) return;
    if (seenMessageIds.has(envelope.messageId)) return;

    seenMessageIds.set(envelope.messageId, envelope.sentAt);
    while (seenMessageIds.size > MAX_SEEN_MESSAGES) {
      seenMessageIds.delete(seenMessageIds.keys().next().value);
    }
    for (const listener of [...messageListeners]) {
      try { await listener(envelope); }
      catch (error) { report(error); }
    }
  }

  try {
    readyTimer = setTimeout(() => settleReady(
      new Error("Les relais Nostr n'ont pas confirmé l'abonnement de signalisation.")
    ), readyTimeoutMs);
    subscription = pool.subscribe(relayUrls, {
      kinds: [NOSTR_SIGNAL_KIND],
      "#d": [topic],
      since: Math.max(0, Math.floor(Date.now() / 1000) - maxAgeSeconds)
    }, {
      maxWait: readyTimeoutMs,
      onevent(event) { void receiveEvent(event).catch(report); },
      oneose() { settleReady(); },
      onclose(reasons) {
        if (!readySettled) settleReady(new Error("Aucun relais Nostr n'a accepté l'abonnement."));
        if (!closed && Array.isArray(reasons) && reasons.length) {
          report(new Error("La connexion aux relais Nostr a été fermée."));
        }
      }
    });
    await ready;
    if (typeof pool.listConnectionStatus === "function") {
      const statuses = pool.listConnectionStatus();
      if (statuses instanceof Map &&
          (statuses.size === 0 || ![...statuses.values()].some(Boolean))) {
        throw new Error("Aucun relais Nostr n'est connecté.");
      }
    }
  } catch (error) {
    if (readyTimer !== null) clearTimeout(readyTimer);
    try { subscription?.close("signalisation initialization failed"); } catch {}
    if (ownsPool) {
      try { pool.destroy(); } catch {}
    }
    invitationSecret.fill(0);
    secretKey.fill(0);
    throw error;
  }

  async function closeRelayResources() {
    try { subscription?.close("pAIllasse signaling session closed"); } catch {}
    subscription = null;
    // nostr-tools schedules the CLOSE frame on the relay connection promise
    // without awaiting it. Let that microtask flush before destroy() closes
    // the shared WebSocket, otherwise the queued send races a CLOSING socket.
    await Promise.resolve();
    if (ownsPool) {
      try { pool.destroy(); } catch {}
    }
  }

  async function send(type, payload, { to = null } = {}) {
    if (closed) throw new Error("La session de signalisation est fermée.");
    if (!MESSAGE_TYPES.has(type)) throw new TypeError("Type de signalisation inconnu.");
    validatePayload(payload);
    if (to !== null && (typeof to !== "string" || !HEX_PUBLIC_KEY.test(to))) {
      throw new TypeError("Clé publique de destination invalide.");
    }

    const sentAt = Math.floor(Date.now() / 1000);
    const envelope = {
      v: 1,
      room: topic,
      sessionId,
      messageId: randomId(),
      from: publicKey,
      to,
      type,
      sentAt,
      payload
    };
    const content = await encryptEnvelope(envelope, encryptionKey, topic);
    if (closed) throw new Error("La session de signalisation est fermée.");
    const tags = [["d", topic], ["t", NOSTR_SIGNAL_PROTOCOL]];
    if (to) tags.push(["p", to]);
    const event = finalizeEvent({
      kind: NOSTR_SIGNAL_KIND,
      created_at: sentAt,
      tags,
      content
    }, secretKey);

    // Encryption is asynchronous: close() may have destroyed the pool while
    // this send was preparing its event. Never publish after session closure.
    if (closed) throw new Error("La session de signalisation est fermée.");
    activePublications++;
    let timer;
    try {
      const publications = pool.publish(relayUrls, event, { maxWait: publishTimeoutMs });
      if (!Array.isArray(publications) || publications.length === 0) {
        throw new Error("Aucun relais Nostr n'est disponible pour publier le signal.");
      }
      await Promise.race([
        Promise.any(publications),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("La publication Nostr a expiré.")), publishTimeoutMs);
        })
      ]);
      return event.id;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      activePublications--;
      if (closeResourcesWhenIdle && activePublications === 0) void closeRelayResources();
    }
  }

  return {
    publicKey,
    sessionId,
    scope,
    send,
    subscribe(listener) {
      if (closed) throw new Error("La session de signalisation est fermée.");
      if (typeof listener !== "function") throw new TypeError("Le listener doit être une fonction.");
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    get closed() { return closed; },
    close() {
      if (closed) return;
      closed = true;
      if (activePublications === 0) {
        void closeRelayResources();
      } else {
        // SimplePool may share relay sockets between subscriptions and
        // publications. Closing either side can invalidate an in-flight send.
        closeResourcesWhenIdle = true;
      }
      invitationSecret.fill(0);
      secretKey.fill(0);
      seenMessageIds.clear();
      messageListeners.clear();
    }
  };
}
