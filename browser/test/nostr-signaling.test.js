import test from "node:test";
import assert from "node:assert/strict";
import { generateSecretKey } from "nostr-tools/pure";
import { createNostrSignalingSession, NOSTR_SIGNAL_KIND } from "../src/collaboration/nostr-signaling.js";

class FakeNostrNetwork {
  constructor() {
    this.subscriptions = [];
    this.events = [];
  }
  subscribe(relays, filter, params) {
    const subscription = { relays, filter, params, closed: false };
    this.subscriptions.push(subscription);
    queueMicrotask(() => params.oneose?.());
    return {
      close: () => { subscription.closed = true; }
    };
  }
  publish(event) {
    this.events.push(event);
    for (const subscription of this.subscriptions) {
      if (subscription.closed) continue;
      if (!subscription.filter.kinds.includes(event.kind)) continue;
      const topic = subscription.filter["#d"] || [];
      if (!event.tags.some(tag => tag[0] === "d" && topic.includes(tag[1]))) continue;
      queueMicrotask(() => {
        if (!subscription.closed) subscription.params.onevent(event);
      });
    }
  }
}

class FakeNostrPool {
  constructor(network) { this.network = network; this.publishCalls = 0; }
  subscribe(relays, filter, params) { return this.network.subscribe(relays, filter, params); }
  publish(relays, event) {
    this.publishCalls++;
    this.network.publish(event);
    return [Promise.resolve(event.id)];
  }
}

const relay = "wss://relay.example";
const inviteSecret = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

async function waitFor(predicate, message = "Le message Nostr attendu n'est pas arrivé.") {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error(message);
}

async function createSession(network, options = {}) {
  return createNostrSignalingSession({
    relays: [relay],
    projectId: "project-test",
    inviteSecret: options.inviteSecret || inviteSecret(),
    pool: options.pool || new FakeNostrPool(network),
    secretKey: options.secretKey || generateSecretKey(),
    onMessage: options.onMessage || (() => {}),
    onError: options.onError || (() => {}),
    scope: options.scope || ""
  });
}

test("isolates presentation signaling from document rendezvous with a distinct topic and key", async () => {
  const network = new FakeNostrNetwork();
  const secret = inviteSecret();
  const received = [];
  const [documentSession, presentationSession] = await Promise.all([
    createSession(network, { inviteSecret: secret }),
    createSession(network, { inviteSecret: secret, scope: "presentation", onMessage: message => received.push(message) })
  ]);
  try {
    assert.equal(documentSession.scope, "");
    assert.equal(presentationSession.scope, "presentation");
    const topics = network.subscriptions.map(subscription => subscription.filter["#d"][0]);
    assert.equal(new Set(topics).size, 2);
    await documentSession.send("hello", { protocolVersion: 1, capabilities: ["webrtc-datachannel-sync-v1"] });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(received.length, 0, "une session de présentation ne doit pas recevoir le rendez-vous documentaire");
    await assert.rejects(() => createSession(network, { inviteSecret: secret, scope: "../presentation" }), /Portée de signalisation invalide/);
  } finally { documentSession.close(); presentationSession.close(); secret.fill(0); }
});

test("encrypts SDP signaling and routes a targeted ephemeral event only to its peer", async () => {
  const network = new FakeNostrNetwork();
  const secret = inviteSecret();
  const receivedB = [];
  const receivedC = [];
  const [a, b, c] = await Promise.all([
    createSession(network, { inviteSecret: secret }),
    createSession(network, { inviteSecret: secret, onMessage: message => receivedB.push(message) }),
    createSession(network, { inviteSecret: secret, onMessage: message => receivedC.push(message) })
  ]);
  try {
    const eventId = await a.send("offer", { sdp: "v=0\r\nexample-sdp" }, { to: b.publicKey });
    await waitFor(() => receivedB.length === 1);
    assert.equal(receivedB[0].type, "offer");
    assert.equal(receivedB[0].payload.sdp, "v=0\r\nexample-sdp");
    assert.equal(receivedB[0].from, a.publicKey);
    assert.equal(receivedB[0].to, b.publicKey);
    assert.equal(receivedC.length, 0);

    const event = network.events[0];
    assert.equal(event.id, eventId);
    assert.equal(event.kind, NOSTR_SIGNAL_KIND);
    assert.ok(!event.content.includes("example-sdp"));
    assert.ok(!JSON.stringify(event.tags).includes("project-test"));
    assert.ok(event.tags.some(tag => tag[0] === "d" && tag[1] !== "project-test"));
    assert.ok(event.tags.some(tag => tag[0] === "p" && tag[1] === b.publicKey));
  } finally {
    a.close(); b.close(); c.close();
  }
});

test("does not deliver across projects or invitation secrets", async () => {
  const network = new FakeNostrNetwork();
  const secret = inviteSecret();
  const received = [];
  const a = await createSession(network, { inviteSecret: secret });
  const wrongSecret = await createSession(network, { inviteSecret: inviteSecret(), onMessage: message => received.push(message) });
  const wrongProject = await createNostrSignalingSession({
    relays: [relay],
    projectId: "another-project",
    inviteSecret: secret,
    pool: new FakeNostrPool(network),
    secretKey: generateSecretKey(),
    onMessage: message => received.push(message)
  });
  try {
    await a.send("hello", { purpose: "test" });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(received.length, 0);
  } finally {
    a.close(); wrongSecret.close(); wrongProject.close();
  }
});

test("deduplicates replayed messages and ignores tampered Nostr events", async () => {
  const network = new FakeNostrNetwork();
  const secret = inviteSecret();
  const received = [];
  const a = await createSession(network, { inviteSecret: secret });
  const b = await createSession(network, { inviteSecret: secret, onMessage: message => received.push(message) });
  try {
    await a.send("hello", { status: "ready" });
    await waitFor(() => received.length === 1);
    const event = network.events[0];
    network.publish(event);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(received.length, 1);

    const tampered = { ...event, content: event.content.slice(0, -4) + "AAAA" };
    network.publish(tampered);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(received.length, 1);
  } finally {
    a.close(); b.close();
  }
});

test("closing a signaling session removes its subscription", async () => {
  const network = new FakeNostrNetwork();
  const secret = inviteSecret();
  const received = [];
  const a = await createSession(network, { inviteSecret: secret });
  const b = await createSession(network, { inviteSecret: secret, onMessage: message => received.push(message) });
  b.close();
  try {
    await a.send("hello", { status: "after-close" });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(received.length, 0);
    assert.equal(b.closed, true);
  } finally {
    a.close();
  }
});

test("requires secure relay URLs and a 32-byte invitation secret", async () => {
  const pool = new FakeNostrPool(new FakeNostrNetwork());
  await assert.rejects(() => createNostrSignalingSession({
    relays: ["ws://relay.example"], projectId: "project", inviteSecret: inviteSecret(), pool
  }), /WSS/);
  await assert.rejects(() => createNostrSignalingSession({
    relays: [relay], projectId: "project", inviteSecret: new Uint8Array(12), pool
  }), /32 octets/);
});

test("does not publish an event whose encryption finishes after session close", async () => {
  const network = new FakeNostrNetwork();
  const pool = new FakeNostrPool(network);
  const session = await createSession(network, { pool });
  const pending = session.send("hello", { protocolVersion: 1, capabilities: [] });
  session.close();
  await assert.rejects(pending, /session de signalisation est fermée/);
  assert.equal(pool.publishCalls, 0, "aucune publication ne doit démarrer après la fermeture");
});
