import test from "node:test";
import assert from "node:assert/strict";
import { pairGatewaySession } from "../src/gateways/local-pairing.js";

const token = "A".repeat(43);

test("pairs with a personal gateway and keeps its scoped token in memory", async () => {
  let captured;
  const session = await pairGatewaySession({
    endpoint: "http://127.0.0.1:43821",
    pairingCode: "B".repeat(32),
    now: () => 1_000,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({
        sessionToken: token, expiresAt: 120_000, scopes: ["llm-inference", "scoring"]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  assert.equal(captured.url, "http://127.0.0.1:43821/v1/local/pair");
  assert.equal(captured.options.credentials, "omit");
  assert.equal(captured.options.cache, "no-store");
  assert.equal(await session.getSessionToken(), token);
  assert.deepEqual(session.scopes, ["llm-inference", "scoring"]);
  assert.equal(JSON.stringify(session).includes(token), false);
});

test("rejects insecure non-loopback gateway endpoints and invalid pairing responses", async () => {
  await assert.rejects(pairGatewaySession({
    endpoint: "http://192.168.1.10:43821",
    pairingCode: "B".repeat(32)
  }), /HTTPS/);
  await assert.rejects(pairGatewaySession({
    endpoint: "http://localhost:43821",
    pairingCode: "B".repeat(32)
  }), /HTTPS/);
  await assert.rejects(pairGatewaySession({
    endpoint: "https://gateway.example",
    pairingCode: "B".repeat(32),
    fetchImpl: async () => new Response(JSON.stringify({
      sessionToken: "short", expiresAt: 50_000, scopes: ["llm-inference"]
    }), { status: 200 })
  }), /session invalide/);
});


test("refreshes a session before expiry and preserves its exact capability scopes", async () => {
  let now = 1_000;
  const calls = [];
  const refreshedToken = "C".repeat(43);
  const session = await pairGatewaySession({
    endpoint: "http://127.0.0.1:43821",
    pairingCode: "B".repeat(32),
    now: () => now,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/pair")) return new Response(JSON.stringify({
        sessionToken: token, expiresAt: 50_000, scopes: ["llm-inference", "scoring"]
      }), { status: 200 });
      if (url.endsWith("/refresh")) return new Response(JSON.stringify({
        sessionToken: refreshedToken, expiresAt: 120_000, scopes: ["llm-inference", "scoring"]
      }), { status: 200 });
      throw new Error("unexpected request");
    }
  });
  assert.equal(await session.getSessionToken(), refreshedToken);
  assert.equal(calls[1].url, "http://127.0.0.1:43821/v1/local/refresh");
  assert.equal(calls[1].options.credentials, "omit");
  assert.equal(calls[1].options.headers.authorization, "Bearer " + token);
  assert.equal(session.expiresAt, 120_000);
});

test("expires the in-memory token and requires a new pairing", async () => {
  let now = 1_000;
  const session = await pairGatewaySession({
    endpoint: "http://127.0.0.1:43821",
    pairingCode: "B".repeat(32),
    now: () => now,
    fetchImpl: async () => new Response(JSON.stringify({
      sessionToken: token, expiresAt: 2_000, scopes: ["llm-inference"]
    }), { status: 200 })
  });
  now = 2_001;
  await assert.rejects(session.getSessionToken(), /expiré/);
});

test("revokes the server session and clears the local token", async () => {
  const calls = [];
  const session = await pairGatewaySession({
    endpoint: "http://127.0.0.1:43821",
    pairingCode: "B".repeat(32),
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/pair")) return new Response(JSON.stringify({
        sessionToken: token, expiresAt: Date.now() + 60_000, scopes: ["llm-inference"]
      }), { status: 200 });
      return new Response(null, { status: 204 });
    }
  });
  assert.equal(await session.revoke(), true);
  assert.equal(calls[1].url, "http://127.0.0.1:43821/v1/local/revoke-session");
  assert.equal(calls[1].options.headers.authorization, "Bearer " + token);
  await assert.rejects(session.getSessionToken(), /expiré/);
});
