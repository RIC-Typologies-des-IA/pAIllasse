import { SimplePool } from "nostr-tools/pool";
import { finalizeEvent, getPublicKey, verifyEvent } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import { decodeBase64Url, validateInvitation } from "./invitation.js";

export const COLLABORATION_SIGNAL_KIND = 25050;
export const COLLABORATION_SIGNAL_TYPES = Object.freeze([
  "join-request", "join-accepted", "join-rejected", "offer", "answer", "ice-candidate", "renegotiate", "peer-disconnect"
]);
const ALLOWED_TYPES = new Set(COLLABORATION_SIGNAL_TYPES);
const encoder = new TextEncoder();
const PUBKEY = /^[0-9a-f]{64}$/i;
const MAX_PLAINTEXT_BYTES = 48 * 1024;

function randomId() {
  return globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}

async function createProof(key, body) {
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(body)));
  let binary = "";
  for (const byte of new Uint8Array(signature)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function verifyProof(key, body, proof) {
  try {
    const bytes = decodeBase64Url(proof);
    return await crypto.subtle.verify("HMAC", key, bytes, encoder.encode(JSON.stringify(body)));
  } catch {
    return false;
  }
}

class NostrSignalingClient {
  constructor({ secretKey, invitation, pool, now, maxPlaintextBytes }) {
    if (!(secretKey instanceof Uint8Array) || secretKey.length !== 32) throw new Error("Clé secrète Nostr invalide.");
    this.secretKey = secretKey;
    this.publicKey = getPublicKey(secretKey);
    this.invitation = invitation;
    this.relays = invitation.relays;
    this.pool = pool || new SimplePool();
    this.ownsPool = !pool;
    this.now = now || (() => Date.now());
    this.maxPlaintextBytes = maxPlaintextBytes || MAX_PLAINTEXT_BYTES;
    this.hmacKeyPromise = crypto.subtle.importKey("raw", decodeBase64Url(invitation.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    this.seenEventIds = new Set();
    this.subscription = null;
    this.closed = false;
  }

  async send(recipientPubkey, type, payload) {
    if (this.closed) throw new Error("Client de signalisation fermé.");
    if (!PUBKEY.test(recipientPubkey || "")) throw new Error("Clé publique destinataire invalide.");
    if (!ALLOWED_TYPES.has(type)) throw new Error("Type de signalisation inconnu : " + type);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("La charge utile de signalisation doit être un objet.");
    const body = {
      version: 1,
      id: randomId(),
      type,
      topicHash: this.invitation.topicHash,
      senderPubkey: this.publicKey,
      recipientPubkey,
      sentAt: this.now(),
      payload
    };
    const plaintext = JSON.stringify({ ...body, proof: await createProof(await this.hmacKeyPromise, body) });
    if (encoder.encode(plaintext).length > this.maxPlaintextBytes) throw new Error("Message de signalisation trop volumineux.");
    const conversationKey = nip44.v2.utils.getConversationKey(this.secretKey, recipientPubkey);
    const content = nip44.v2.encrypt(plaintext, conversationKey);
    const event = finalizeEvent({
      kind: COLLABORATION_SIGNAL_KIND,
      created_at: Math.floor(body.sentAt / 1000),
      tags: [["p", recipientPubkey], ["d", this.invitation.topicHash], ["t", "paillasse-collab-v1"], ["t", type]],
      content
    }, this.secretKey);
    const results = await Promise.allSettled(this.pool.publish(this.relays, event));
    if (!results.some(result => result.status === "fulfilled")) throw new Error("Aucun relais Nostr n'a accepté le message de signalisation.");
    return event.id;
  }

  subscribe({ onMessage, onError = () => {}, signal, since } = {}) {
    if (this.closed) throw new Error("Client de signalisation fermé.");
    if (this.subscription) throw new Error("Une écoute Nostr est déjà active.");
    if (typeof onMessage !== "function") throw new Error("Un gestionnaire de message est requis.");
    const filter = {
      kinds: [COLLABORATION_SIGNAL_KIND],
      "#p": [this.publicKey],
      "#d": [this.invitation.topicHash],
      since: Math.max(0, Math.floor((since ?? this.invitation.createdAt - 60000) / 1000))
    };
    this.subscription = this.pool.subscribeMany(this.relays, filter, {
      onevent: event => { void this.#handleEvent(event, onMessage, onError); },
      onclose: reasons => onError(new Error("Écoute Nostr terminée : " + (Array.isArray(reasons) ? reasons.join(", ") : String(reasons || ""))))
    });
    const close = () => { void this.stopSubscription(); };
    signal?.addEventListener("abort", close, { once: true });
    return { close, filter };
  }

  async #handleEvent(event, onMessage, onError) {
    try {
      if (!event || event.kind !== COLLABORATION_SIGNAL_KIND || !verifyEvent(event)) return;
      if (this.seenEventIds.has(event.id)) return;
      const recipient = event.tags?.find(tag => tag[0] === "p")?.[1];
      const topic = event.tags?.find(tag => tag[0] === "d")?.[1];
      if (recipient !== this.publicKey || topic !== this.invitation.topicHash) return;
      if (event.created_at * 1000 < this.invitation.createdAt - 60000 || event.created_at * 1000 > this.now() + 300000) return;
      if (typeof event.content !== "string" || event.content.length > this.maxPlaintextBytes * 2) return;
      const conversationKey = nip44.v2.utils.getConversationKey(this.secretKey, event.pubkey);
      const plaintext = nip44.v2.decrypt(event.content, conversationKey);
      if (encoder.encode(plaintext).length > this.maxPlaintextBytes) return;
      const envelope = JSON.parse(plaintext);
      const { proof, ...body } = envelope;
      if (body.version !== 1 || !ALLOWED_TYPES.has(body.type) || !body.id
        || body.topicHash !== this.invitation.topicHash || body.senderPubkey !== event.pubkey
        || body.recipientPubkey !== this.publicKey || !Number.isFinite(body.sentAt)
        || Math.abs(event.created_at * 1000 - body.sentAt) > 120000
        || body.sentAt < this.invitation.createdAt - 60000
        || !body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) return;
      if (!await verifyProof(await this.hmacKeyPromise, body, proof)) return;
      this.seenEventIds.add(event.id);
      if (this.seenEventIds.size > 10000) this.seenEventIds.delete(this.seenEventIds.values().next().value);
      onMessage({ ...body, eventId: event.id });
    } catch (error) {
      onError(error);
    }
  }

  async stopSubscription() {
    const current = this.subscription;
    this.subscription = null;
    if (current?.close) await current.close();
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    await this.stopSubscription();
    if (this.ownsPool) this.pool.close(this.relays);
    this.seenEventIds.clear();
  }
}

export async function createNostrSignalingClient(options) {
  const invitation = await validateInvitation(options.invitation);
  return new NostrSignalingClient({ ...options, invitation });
}
