import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import {
  createLocalParticipantIdentity
} from "../src/collaboration/identity-vault.js";
import {
  ensureMachineIdentity,
  createMachineLinkRequest,
  approveMachineLinkRequest,
  acceptMachineLinkCertificate,
  createMachineIdentityProof
} from "../src/collaboration/machine-identity.js";
import { createPersonalGateway } from "../../gateway/src/runtime.mjs";
import { connectPersonalGateway } from "../src/gateways/personal.js";
import { createCapabilityRouter } from "../src/gateways/router.js";

const ORIGIN = "https://ric-typologies-des-ia.github.io";
const PRODUCT_ID = "org.ric.personal-gateway-test";

async function withDatabase(run) {
  const name = "personal-gateway-e2e-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try { await run(db); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Database still blocked"));
    });
  }
}

test("PWA discovers, verifies, pairs, grants and invokes a personal gateway without receiving provider credentials", async t => {
  await withDatabase(async db => {
    const participant = await createLocalParticipantIdentity(db, PRODUCT_ID);
    const machine = await ensureMachineIdentity(db, PRODUCT_ID);
    const linkRequest = await createMachineLinkRequest(db, PRODUCT_ID, machine);
    const certificate = await approveMachineLinkRequest(participant, linkRequest);
    const linkedIdentity = await acceptMachineLinkCertificate(db, PRODUCT_ID, machine, certificate);

    const directory = await import("node:fs/promises").then(module => module.mkdtemp(
      (await import("node:path")).join((await import("node:os")).tmpdir(), "paillasse-e2e-vault-")
    ));
    const vaultPath = (await import("node:path")).join(directory, "vault", "credentials.vault");
    const runtime = await createPersonalGateway({
      identity: {
        machineId: machine.machineId,
        localId: "personal",
        gatewayId: "gateway:" + machine.machineId + ":personal",
        ownerIdentityId: linkedIdentity.identityId,
        name: "Laptop personal gateway"
      },
      vaultPath,
      vaultPassphrase: "a-very-long-test-passphrase",
      initializeVault: true,
      providerModels: [{
        id: "llm:default",
        label: "Default model",
        capabilityId: "llm-inference",
        endpoint: "https://provider.example/v1/chat/completions",
        upstreamModel: "provider-model-exact",
        credentialRef: "provider:primary"
      }],
      createIdentityProof: payload => createMachineIdentityProof(machine, linkedIdentity, payload),
      allowedOrigins: [ORIGIN],
      host: "127.0.0.1",
      port: 0,
      fetchImpl: async (url, options = {}) => {
        if (String(url).startsWith("http://127.0.0.1:")) {
          const headers = new Headers(options.headers || {});
          headers.set("Origin", ORIGIN);
          return fetch(url, { ...options, headers });
        }
        assert.equal(String(url), "https://provider.example/v1/chat/completions");
        assert.equal(options.headers.authorization, "Bearer provider-secret-never-in-browser");
        return new Response(JSON.stringify({
          choices: [{ message: { content: "response from personal gateway" } }]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    let connection = null;
    t.after(async () => {
      if (connection) await connection.disconnect().catch(() => {});
      await runtime.close();
      await (await import("node:fs/promises")).rm(directory, { recursive: true, force: true });
    });

    await runtime.vault.setSecret("provider:primary", "provider-secret-never-in-browser");
    const address = await runtime.start();
    const endpoint = "http://127.0.0.1:" + address.port;
    const pairing = runtime.issuePairingCode({
      origin: ORIGIN, scopes: ["llm-inference"]
    });

    connection = await connectPersonalGateway(db, PRODUCT_ID, {
      endpoint, pairingCode: pairing.code,
      fetchImpl: runtimeFetch
    });

    async function runtimeFetch(url, options = {}) {
      if (String(url).startsWith("http://127.0.0.1:")) {
        const headers = new Headers(options.headers || {});
        headers.set("Origin", ORIGIN);
        return fetch(url, { ...options, headers });
      }
      return runtime.fetchImpl?.(url, options);
    }

    assert.equal(connection.gateway.trustStatus, "trusted");
    assert.equal(connection.gateway.connectionStatus, "authenticated");
    assert.equal(connection.manifest.capabilities[0].id, "llm-inference");
    assert.equal(JSON.stringify(connection.manifest).includes("provider-secret-never-in-browser"), false);

    const grant = await connection.authorizeCapability("llm-inference", { scope: "personal-chat" });
    assert.equal(grant.capabilityId, "llm-inference");

    const router = createCapabilityRouter({
      db,
      productId: PRODUCT_ID,
      getSessionToken: gatewayId => {
        assert.equal(gatewayId, connection.gateway.gatewayId);
        return connection.session.getSessionToken();
      },
      fetchImpl: runtimeFetch
    });
    const result = await router.invoke("llm-inference", {
      operation: "chat-completions",
      requestId: "personal-gateway-e2e-request-01",
      modelId: "llm:default",
      input: { messages: [{ role: "user", content: "hello" }] }
    });
    assert.equal(result.result.choices[0].message.content, "response from personal gateway");
    assert.equal(JSON.stringify(result).includes("provider-secret-never-in-browser"), false);

    await connection.disconnect();
    await assert.rejects(router.invoke("llm-inference", {
      operation: "chat-completions",
      requestId: "personal-gateway-e2e-request-02",
      modelId: "llm:default",
      input: { messages: [{ role: "user", content: "after revoke" }] }
    }), /route gateway n'est pas utilisable/);
  });
});
