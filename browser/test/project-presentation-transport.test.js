import test from "node:test";
import assert from "node:assert/strict";
import { createProjectPresentationTransport } from "../src/collaboration/project-presentation-transport.js";
import { WEBRTC_PRESENTATION_CAPABILITY } from "../src/collaboration/protocol.js";

class FakeChannel {
  constructor() {
    this.label = "paillasse-presentation-v1";
    this.readyState = "open";
    this.listeners = new Map();
    this.peer = null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  send(data) {
    if (this.readyState !== "open" || !this.peer) throw new Error("channel unavailable");
    queueMicrotask(() => {
      for (const listener of [...(this.peer.listeners.get("message") || [])]) {
        listener({ data });
      }
    });
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    for (const listener of [...(this.listeners.get("close") || [])]) listener({});
    this.peer?.close();
  }
}

function createPair({ leftSeesRight = ["read", "present"], rightSeesLeft = ["read", "present"] } = {}) {
  const leftChannel = new FakeChannel();
  const rightChannel = new FakeChannel();
  leftChannel.peer = rightChannel;
  rightChannel.peer = leftChannel;
  const leftId = "1".repeat(64);
  const rightId = "2".repeat(64);
  function factory(channel, peerId, permissions) {
    return options => ({
      async start() {
        assert.deepEqual(options.dataChannels, [
          { label: "paillasse-presentation-v1", ordered: true }
        ]);
        assert.deepEqual(options.capabilities, [WEBRTC_PRESENTATION_CAPABILITY]);
        await options.onDataChannel({
          peerId, channel,
          authorization: { allowed: true, permissions, identityPublicKey: { kty: "EC" } }
        });
      },
      close() { channel.close(); },
      closePeer() { channel.close(); },
      get peerIds() { return [peerId]; },
      get connectedPeerIds() { return [peerId]; }
    });
  }
  return {
    leftId, rightId,
    leftFactory: factory(leftChannel, rightId, leftSeesRight),
    rightFactory: factory(rightChannel, leftId, rightSeesLeft)
  };
}

function createTransport({ id, meshFactory, permissions = ["read", "present"], onSnapshot = () => {} }) {
  return createProjectPresentationTransport({
    signaling: { publicKey: id, projectId: "project-one", close() {} },
    projectId: "project-one",
    meshFactory,
    authorizePeer: async () => ({ allowed: true, permissions }),
    identityProofProvider: async () => ({ signature: "signed", identityPublicKey: { kty: "EC" } }),
    localPermissions: permissions,
    onSnapshot
  });
}

async function waitFor(predicate, message) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error(message);
}

test("uses a dedicated presentation channel and serializes authorized co-presenter commands", async () => {
  const pair = createPair();
  const leftSnapshots = [];
  const rightSnapshots = [];
  const left = createTransport({
    id: pair.leftId, meshFactory: pair.leftFactory,
    onSnapshot: snapshot => leftSnapshots.push(snapshot)
  });
  const right = createTransport({
    id: pair.rightId, meshFactory: pair.rightFactory,
    onSnapshot: snapshot => rightSnapshots.push(snapshot)
  });
  try {
    await Promise.all([left.start(), right.start()]);
    left.startPresentation({ route: "/projects", resourceId: "project-one:main-document" });
    await waitFor(() => right.getSnapshot()?.participants.includes(pair.rightId),
      "Le participant distant n'a pas reçu l'instantané initial.");

    left.inviteCoPresenter(pair.rightId);
    await waitFor(() => rightSnapshots.some(snapshot => snapshot?.pendingPromotion === true),
      "L'invitation de co-présentation n'a pas été notifiée.");
    right.acceptCoPresentation();
    await waitFor(() => right.getSnapshot()?.presenters.includes(pair.rightId),
      "La promotion acceptée n'a pas été séquencée.");

    right.command("navigate", { route: "/projects", resourceId: "project-one:main-document" });
    await waitFor(() => left.getSnapshot()?.sequence === 1,
      "La commande du co-présentateur n'a pas été séquencée.");
    assert.equal(left.getSnapshot().state.route, "/projects");
    assert.equal(right.getSnapshot().sequence, 1);

    left.requestTransfer(pair.rightId);
    await waitFor(() => right.getSnapshot()?.pendingTransfer?.to === pair.rightId,
      "La demande de transfert n'a pas été publiée.");
    const previousEpoch = right.getSnapshot().epoch;
    right.acceptTransfer();
    await waitFor(() => left.getSnapshot()?.leadPresenterId === pair.rightId,
      "Le transfert accepté n'a pas été appliqué par le séquenceur.");
    assert.equal(left.getSnapshot().epoch, previousEpoch + 1);
    right.command("navigate", { route: "/projects", resourceId: "project-one:main-document" });
    await waitFor(() => left.getSnapshot()?.sequence === 2,
      "Le nouveau présentateur n'a pas pu commander après le transfert.");
  } finally {
    await Promise.all([left.close(), right.close()]);
  }
});

test("rejects a project reader without the separate present capability", async () => {
  const pair = createPair({ leftSeesRight: ["read"], rightSeesLeft: ["read", "present"] });
  const left = createTransport({
    id: pair.leftId, meshFactory: pair.leftFactory,
    permissions: ["read", "present"]
  });
  const right = createTransport({
    id: pair.rightId, meshFactory: pair.rightFactory,
    permissions: ["read"]
  });
  try {
    await Promise.all([left.start(), right.start()]);
    left.startPresentation({ route: "/projects" });
    await waitFor(() => right.getSnapshot()?.participants.includes(pair.rightId),
      "Le lecteur n'a pas reçu l'instantané.");
    assert.throws(() => left.inviteCoPresenter(pair.rightId), /capacité present/);
    assert.throws(() => right.command("navigate", { route: "/projects" }), /capacité de présentation/);
  } finally {
    await Promise.all([left.close(), right.close()]);
  }
});

test("rejects private document and view identifiers from presentation state", async () => {
  const pair = createPair();
  const left = createTransport({ id: pair.leftId, meshFactory: pair.leftFactory });
  try {
    await left.start();
    assert.throws(() => left.startPresentation({
      route: "/projects", resourceId: "another-user-private-document"
    }), /ressource du projet/);
    assert.throws(() => left.startPresentation({
      route: "/projects", viewId: "private-view"
    }), /identifiants de vue/);
  } finally {
    await left.close();
  }
});

test("starts with a safe project route by default and clears a remote snapshot when its coordinator disconnects", async () => {
  const pair = createPair();
  const left = createTransport({ id: pair.leftId, meshFactory: pair.leftFactory });
  const rightSnapshots = [];
  const right = createTransport({
    id: pair.rightId, meshFactory: pair.rightFactory,
    onSnapshot: snapshot => rightSnapshots.push(snapshot)
  });
  try {
    await Promise.all([left.start(), right.start()]);
    const snapshot = left.startPresentation();
    assert.equal(snapshot.state.route, "/projects");
    await waitFor(() => right.getSnapshot()?.sessionId === snapshot.sessionId,
      "Le lecteur n'a pas reçu la présentation initiale.");
    await left.close();
    await waitFor(() => right.getSnapshot() === null,
      "La fermeture du présentateur n'a pas effacé l'instantané distant.");
    assert.ok(rightSnapshots.includes(null));
  } finally {
    await right.close();
  }
});
