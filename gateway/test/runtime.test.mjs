import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPersonalGateway } from "../src/runtime.mjs";

const ORIGIN = "https://ric-typologies-des-ia.github.io";
const MACHINE = "machine:" + "a".repeat(64);

test("personal runtime keeps provider credentials server-side across pairing and inference", async t => {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-personal-gateway-"));
  const runtime = await createPersonalGateway({
    identity: {
      machineId: MACHINE,
      localId: "personal",
      gatewayId: "gateway:" + MACHINE + ":personal",
      ownerIdentityId: "participant:test",
      name: "Personal gateway"
    },
    vaultPath: join(directory, "vault", "credentials.vault"),
    vaultPassphrase: "a-very-long-test-passphrase",
    initializeVault: true,
    providerModels: [{
      id: "llm:default",
      label: "Default model",
      capabilityId: "llm-inference",
      endpoint: "https://provider.example/v1/chat/completions",
      upstreamModel: "provider-model",
      credentialRef: "provider:primary"
    }],
    createIdentityProof: async challenge => ({ testOnly: true, nonce: challenge.nonce || null }),
    allowedOrigins: [ORIGIN],
    host: "127.0.0.1",
    port: 0,
    fetchImpl: async (url, options) => {
      assert.equal(options.headers.authorization, "Bearer provider-secret");
      return new Response(JSON.stringify({ choices: [{ message: { content: "private gateway response" } }] }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  await runtime.vault.setSecret("provider:primary", "provider-secret");
  const address = await runtime.start();
  const base = "http://127.0.0.1:" + address.port;
  const pairing = runtime.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference"] });
  const paired = await fetch(base + "/v1/local/pair", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code })
  });
  assert.equal(paired.status, 200);
  const session = await paired.json();

  const manifestResponse = await fetch(base + "/v1/manifest", {
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + session.sessionToken,
      "X-Paillasse-Challenge": "challenge-123456789"
    }
  });
  assert.equal(manifestResponse.status, 200);
  const manifestEnvelope = await manifestResponse.json();
  assert.equal(manifestEnvelope.manifest.capabilities[0].models[0].id, "llm:default");
  assert.equal(JSON.stringify(manifestEnvelope).includes("provider-secret"), false);

  const requestId = "personal-runtime-request-1";
  const inference = await fetch(base + "/v1/capabilities/llm-inference/invoke", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + session.sessionToken,
      "Content-Type": "application/json",
      "Idempotency-Key": requestId
    },
    body: JSON.stringify({
      protocolVersion: 1,
      requestId,
      operation: "chat-completions",
      contractVersion: "1.0.0",
      manifestRevision: manifestEnvelope.manifest.manifestRevision,
      modelId: "llm:default",
      input: { messages: [{ role: "user", content: "hello" }] }
    })
  });
  assert.equal(inference.status, 200);
  const result = await inference.json();
  assert.equal(result.status, "succeeded");
  assert.equal(result.result.choices[0].message.content, "private gateway response");
  assert.equal(JSON.stringify(result).includes("provider-secret"), false);
});

test("personal gateway can expose peer discovery alone without configuring an inference provider or TURN", async t => {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-discovery-gateway-"));
  const runtime = await createPersonalGateway({
    identity: {
      machineId: MACHINE,
      localId: "discovery",
      gatewayId: "gateway:" + MACHINE + ":discovery",
      ownerIdentityId: "participant:test",
      name: "Discovery gateway"
    },
    vaultPath: join(directory, "vault", "credentials.vault"),
    vaultPassphrase: "a-very-long-test-passphrase",
    initializeVault: true,
    createIdentityProof: async challenge => ({ testOnly: true, nonce: challenge.nonce || null }),
    allowedOrigins: [ORIGIN],
    host: "127.0.0.1",
    port: 0,
    getPeerDiscoveryRelays: async ({ principal }) => {
      assert.equal(principal.identityId, "participant:test");
      return { relays: ["wss://relay.example"], expiresAt: Date.now() + 60_000 };
    }
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  assert.deepEqual(runtime.manifest.capabilities.map(item => item.id), ["peer-discovery"]);
  const address = await runtime.start();
  const base = "http://127.0.0.1:" + address.port;
  const pairing = runtime.issuePairingCode({ origin: ORIGIN, scopes: ["peer-discovery"] });
  const paired = await fetch(base + "/v1/local/pair", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code })
  });
  assert.equal(paired.status, 200);
  const session = await paired.json();
  const result = await fetch(base + "/v1/capabilities/peer-discovery/invoke", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + session.sessionToken,
      "Content-Type": "application/json",
      "Idempotency-Key": "discovery-only-request-001"
    },
    body: JSON.stringify({
      protocolVersion: 1,
      requestId: "discovery-only-request-001",
      operation: "get-relays",
      contractVersion: "1.0.0",
      manifestRevision: runtime.manifest.manifestRevision,
      input: {}
    })
  });
  assert.equal(result.status, 200);
  const payload = await result.json();
  assert.equal(payload.status, "succeeded");
  assert.deepEqual(payload.result.relays, ["wss://relay.example"]);
  assert.equal(payload.result.protocol, "nostr");
});

test("personal gateway can expose TURN alone without discovery or inference", async t => {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-turn-gateway-"));
  const runtime = await createPersonalGateway({
    identity: {
      machineId: MACHINE,
      localId: "turn",
      gatewayId: "gateway:" + MACHINE + ":turn",
      ownerIdentityId: "participant:test",
      name: "TURN gateway"
    },
    vaultPath: join(directory, "vault", "credentials.vault"),
    vaultPassphrase: "a-very-long-test-passphrase",
    initializeVault: true,
    createIdentityProof: async challenge => ({ testOnly: true, nonce: challenge.nonce || null }),
    allowedOrigins: [ORIGIN],
    host: "127.0.0.1",
    port: 0,
    issueTurnCredentials: async ({ principal }) => {
      assert.equal(principal.identityId, "participant:test");
      return {
        iceServers: [{
          urls: ["turns:turn.example.test:5349?transport=tcp"],
          username: "temporary-user",
          credential: "temporary-secret"
        }],
        expiresAt: Date.now() + 60_000
      };
    }
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  assert.deepEqual(runtime.manifest.capabilities.map(item => item.id), ["turn-relay"]);
  const address = await runtime.start();
  const base = "http://127.0.0.1:" + address.port;
  const pairing = runtime.issuePairingCode({ origin: ORIGIN, scopes: ["turn-relay"] });
  const paired = await fetch(base + "/v1/local/pair", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code })
  });
  assert.equal(paired.status, 200);
  const session = await paired.json();
  const response = await fetch(base + "/v1/capabilities/turn-relay/invoke", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + session.sessionToken,
      "Content-Type": "application/json",
      "Idempotency-Key": "turn-only-request-001"
    },
    body: JSON.stringify({
      protocolVersion: 1,
      requestId: "turn-only-request-001",
      operation: "get-ice-servers",
      contractVersion: "1.0.0",
      manifestRevision: runtime.manifest.manifestRevision,
      input: {}
    })
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.status, "succeeded");
  assert.equal(payload.result.iceServers[0].username, "temporary-user");
});

test("personal gateway exposes document storage as an independently scoped capability", async t => {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-storage-gateway-"));
  const runtime = await createPersonalGateway({
    identity: {
      machineId: MACHINE,
      localId: "storage",
      gatewayId: "gateway:" + MACHINE + ":storage",
      ownerIdentityId: "participant:test",
      name: "Storage gateway"
    },
    vaultPath: join(directory, "vault", "credentials.vault"),
    vaultPassphrase: "a-very-long-test-passphrase",
    initializeVault: true,
    documentStorage: {
      rootDirectory: join(directory, "objects"),
      authorize: async ({ principal, operation, projectId, resourceId, revisionId }) => ({
        allowed: principal.identityId === "participant:test" &&
          projectId === "project:one" && resourceId === "document:one" &&
          revisionId === "revision:one" &&
          ["store-object", "read-object"].includes(operation)
      })
    },
    createIdentityProof: async challenge => ({ testOnly: true, nonce: challenge.nonce || null }),
    allowedOrigins: [ORIGIN],
    host: "127.0.0.1",
    port: 0
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  assert.deepEqual(runtime.manifest.capabilities.map(item => item.id), ["document-storage"]);
  const address = await runtime.start();
  const base = "http://127.0.0.1:" + address.port;
  const pairing = runtime.issuePairingCode({ origin: ORIGIN, scopes: ["document-storage"] });
  const paired = await fetch(base + "/v1/local/pair", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code })
  });
  assert.equal(paired.status, 200);
  const session = await paired.json();
  const content = Buffer.from("opaque version bytes");
  const digest = createHash("sha256").update(content).digest("hex");
  const invoke = async (operation, input, requestId) => fetch(base + "/v1/capabilities/document-storage/invoke", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + session.sessionToken,
      "Content-Type": "application/json",
      "Idempotency-Key": requestId
    },
    body: JSON.stringify({
      protocolVersion: 1, requestId, operation, contractVersion: "1.0.0",
      manifestRevision: runtime.manifest.manifestRevision, input
    })
  });
  const stored = await invoke("store-object", {
    projectId: "project:one", resourceId: "document:one", revisionId: "revision:one",
    digest, contentBase64: content.toString("base64")
  }, "storage-write-0001");
  assert.equal(stored.status, 200);
  const payload = await stored.json();
  assert.equal(payload.status, "succeeded");
  assert.equal(payload.result.digest, digest);
  const read = await invoke("read-object", {
    projectId: "project:one", resourceId: "document:one", revisionId: "revision:one", digest
  }, "storage-read-0001");
  assert.equal(read.status, 200);
  assert.equal(Buffer.from((await read.json()).result.contentBase64, "base64").toString(), content.toString());
});
