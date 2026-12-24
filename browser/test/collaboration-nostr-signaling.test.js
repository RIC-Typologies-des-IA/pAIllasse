import test from "node:test";
import assert from "node:assert/strict";
import { finalizeEvent } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import { createInvitation, generateNostrIdentity } from "../src/collaboration/invitation.js";
import { createNostrSignalingClient, COLLABORATION_SIGNAL_KIND } from "../src/collaboration/nostr-signaling.js";

class MemoryPool {
  constructor() { this.subscriptions = []; this.events = []; }
  matches(event, filter) {
    const tag = name => event.tags.find(item => item[0] === name)?.[1];
    return filter.kinds.includes(event.kind)
      && filter["#p"].includes(tag("p"))
      && filter["#d"].includes(tag("d"))
      && event.created_at >= filter.since;
  }
  subscribeMany(relays, filter, handlers) {
    const subscription = { filter, handlers, close: async () => { this.subscriptions = this.subscriptions.filter(item => item !== subscription); } };
    this.subscriptions.push(subscription);
    for (const event of this.events) if (this.matches(event, filter)) handlers.onevent(event);
    return subscription;
  }
  publish(relays, event) {
    this.events.push(event);
    for (const subscription of this.subscriptions) if (this.matches(event, subscription.filter)) subscription.handlers.onevent(event);
    return relays.map(() => Promise.resolve("OK"));
  }
  dispatch(event) {
    for (const subscription of this.subscriptions) if (this.matches(event, subscription.filter)) subscription.handlers.onevent(event);
  }
  close() {}
}

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

test("exchanges encrypted, invitation-authenticated signaling messages", async () => {
  const host = generateNostrIdentity();
  const guest = generateNostrIdentity();
  const invitation = (await createInvitation({
    projectId: "project-1",
    hostSecretKey: host.secretKey,
    relays: ["wss://relay.example"],
    baseUrl: "https://app.example/",
    now: Date.now()
  })).invitation;
  const pool = new MemoryPool();
  const hostClient = await createNostrSignalingClient({ secretKey: host.secretKey, invitation, pool });
  const guestClient = await createNostrSignalingClient({ secretKey: guest.secretKey, invitation, pool });
  const received = [];
  hostClient.subscribe({ onMessage: message => received.push(message) });

  await guestClient.send(host.publicKey, "join-request", { displayName: "Alice", capabilities: ["text-sync"] });
  await tick();

  assert.equal(received.length, 1);
  assert.equal(received[0].type, "join-request");
  assert.equal(received[0].payload.displayName, "Alice");
  assert.equal(pool.events[0].kind, COLLABORATION_SIGNAL_KIND);
  assert.equal(pool.events[0].content.includes("Alice"), false);
  assert.equal(pool.events[0].tags.some(tag => tag.includes("project-1")), false);

  pool.dispatch(pool.events[0]);
  await tick();
  assert.equal(received.length, 1);

  await hostClient.close();
  await guestClient.close();
});

test("rejects a correctly signed Nostr event with an invalid invitation proof", async () => {
  const host = generateNostrIdentity();
  const guest = generateNostrIdentity();
  const invitation = (await createInvitation({
    projectId: "project-2",
    hostSecretKey: host.secretKey,
    relays: ["wss://relay.example"],
    baseUrl: "https://app.example/",
    now: Date.now()
  })).invitation;
  const pool = new MemoryPool();
  const hostClient = await createNostrSignalingClient({ secretKey: host.secretKey, invitation, pool });
  const received = [];
  hostClient.subscribe({ onMessage: message => received.push(message) });
  const body = {
    version: 1,
    id: "forged-message",
    type: "join-request",
    topicHash: invitation.topicHash,
    senderPubkey: guest.publicKey,
    recipientPubkey: host.publicKey,
    sentAt: Date.now(),
    payload: { displayName: "Mallory" }
  };
  const key = nip44.v2.utils.getConversationKey(guest.secretKey, host.publicKey);
  const event = finalizeEvent({
    kind: COLLABORATION_SIGNAL_KIND,
    created_at: Math.floor(body.sentAt / 1000),
    tags: [["p", host.publicKey], ["d", invitation.topicHash]],
    content: nip44.v2.encrypt(JSON.stringify({ ...body, proof: "invalid-proof" }), key)
  }, guest.secretKey);
  pool.dispatch(event);
  await tick();
  assert.equal(received.length, 0);
  await hostClient.close();
});
