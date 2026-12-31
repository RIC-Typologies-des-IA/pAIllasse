import test from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import {
  createLocalGatewayServer,
  createLocalSessionAuthority
} from "../src/local-server.mjs";

const ORIGIN = "https://ric-typologies-des-ia.github.io";

test("pairing codes are origin-bound, single-use and issue scoped short-lived sessions", () => {
  let now = 1_000;
  const authority = createLocalSessionAuthority({
    allowedOrigins: [ORIGIN],
    maxSessionTtlMs: 60_000,
    pairingTtlMs: 30_000,
    now: () => now
  });
  const pairing = authority.issuePairingCode({
    origin: ORIGIN,
    scopes: ["llm-inference", "scoring"]
  });
  assert.equal(pairing.scopes.length, 2);
  assert.throws(() => authority.pair({ code: pairing.code, origin: "https://attacker.example" }), /Origine/);
  const session = authority.pair({ code: pairing.code, origin: ORIGIN });
  assert.equal(session.scopes.includes("llm-inference"), true);
  assert.equal(session.scopes.includes("scoring"), true);
  assert.throws(() => authority.pair({ code: pairing.code, origin: ORIGIN }), /invalide/);
  const request = new Request("https://gateway.local/v1/manifest", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + session.sessionToken }
  });
  const principal = authority.authenticateRequest(request);
  assert.equal(principal.authenticated, true);
  assert.deepEqual(principal.grants.map(item => item.capabilityId).sort(), ["llm-inference", "scoring"]);
  assert.equal(authority.revokeSession(session.sessionToken), true);
  assert.equal(authority.authenticateRequest(request), null);
  now += 60_001;
  assert.equal(authority.authenticateRequest(request), null);
});

test("refresh rotates a session token, preserves scopes and cannot be used cross-origin", () => {
  let now = 1_000;
  const authority = createLocalSessionAuthority({
    allowedOrigins: [ORIGIN, "https://other.example"],
    maxSessionTtlMs: 60_000,
    now: () => now
  });
  const pairing = authority.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference", "scoring"] });
  const session = authority.pair({ code: pairing.code, origin: ORIGIN });
  now += 50_000;
  assert.equal(authority.refreshSession(session.sessionToken, "https://other.example"), null);
  assert.notEqual(authority.authenticateRequest(new Request("https://gateway.local/test", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + session.sessionToken }
  })), null);
  const refreshed = authority.refreshSession(session.sessionToken, ORIGIN);
  assert.ok(refreshed);
  assert.notEqual(refreshed.sessionToken, session.sessionToken);
  assert.deepEqual(refreshed.scopes, ["llm-inference", "scoring"]);
  assert.equal(refreshed.expiresAt, now + 60_000);
  assert.equal(authority.authenticateRequest(new Request("https://gateway.local/test", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + session.sessionToken }
  })), null);
  assert.notEqual(authority.authenticateRequest(new Request("https://gateway.local/test", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + refreshed.sessionToken }
  })), null);
});

test("pairing codes expire and cannot be reused", () => {
  let now = 10_000;
  const authority = createLocalSessionAuthority({
    allowedOrigins: [ORIGIN],
    pairingTtlMs: 10_000,
    now: () => now
  });
  const pairing = authority.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference"] });
  now += 10_001;
  assert.throws(() => authority.pair({ code: pairing.code, origin: ORIGIN }), /invalide/);
});

test("loopback server enforces exact Origin and Host, and never enables wildcard CORS", async t => {
  const authority = createLocalSessionAuthority({
    allowedOrigins: [ORIGIN],
    maxSessionTtlMs: 60_000
  });
  const pairing = authority.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference"] });
  const handler = async request => {
    const principal = authority.authenticateRequest(request);
    if (!principal) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    return new Response(JSON.stringify({ identityId: principal.identityId }), {
      headers: { "content-type": "application/json" }
    });
  };
  const local = createLocalGatewayServer({
    handler,
    sessionAuthority: authority,
    allowedOrigins: [ORIGIN],
    host: "127.0.0.1",
    port: 0
  });
  const address = await local.listen();
  t.after(() => local.close());
  const base = "http://127.0.0.1:" + address.port;

  const badOrigin = await fetch(base + "/v1/local/pair", {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code })
  });
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.headers.get("access-control-allow-origin"), null);

  const badHost = await new Promise((resolve, reject) => {
    const outgoing = httpRequest(base + "/v1/local/pair", {
      method: "POST",
      headers: {
        Host: "attacker.example:" + address.port,
        Origin: ORIGIN,
        "Content-Type": "application/json"
      }
    }, incoming => {
      incoming.resume();
      incoming.on("end", () => resolve({ status: incoming.statusCode }));
    });
    outgoing.on("error", reject);
    outgoing.end(JSON.stringify({ code: pairing.code }));
  });
  assert.equal(badHost.status, 421);

  const pairResponse = await fetch(base + "/v1/local/pair", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code })
  });
  assert.equal(pairResponse.status, 200);
  assert.equal(pairResponse.headers.get("access-control-allow-origin"), ORIGIN);
  assert.notEqual(pairResponse.headers.get("access-control-allow-origin"), "*");
  const session = await pairResponse.json();
  const refreshResponse = await fetch(base + "/v1/local/refresh", {
    method: "POST",
    headers: { Origin: ORIGIN, Authorization: "Bearer " + session.sessionToken }
  });
  assert.equal(refreshResponse.status, 200);
  const refreshed = await refreshResponse.json();
  assert.notEqual(refreshed.sessionToken, session.sessionToken);
  assert.deepEqual(refreshed.scopes, session.scopes);

  const protectedResponse = await fetch(base + "/v1/manifest", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + refreshed.sessionToken }
  });
  assert.equal(protectedResponse.status, 200);
  assert.match((await protectedResponse.json()).identityId, /^local-gateway-session:/);

  const revoked = await fetch(base + "/v1/local/revoke-session", {
    method: "POST",
    headers: { Origin: ORIGIN, Authorization: "Bearer " + refreshed.sessionToken }
  });
  assert.equal(revoked.status, 204);
  const afterRevocation = await fetch(base + "/v1/manifest", {
    headers: {
      Origin: ORIGIN,
      Authorization: "Bearer " + session.sessionToken,
      "X-Paillasse-Challenge": "fresh-challenge-value"
    }
  });
  assert.equal(afterRevocation.status, 401);
});

test("local network binding requires TLS and explicit non-wildcard interface", () => {
  const authority = createLocalSessionAuthority({ allowedOrigins: [ORIGIN] });
  const handler = async () => new Response("{}");
  assert.throws(() => createLocalGatewayServer({
    handler, sessionAuthority: authority,
    allowedOrigins: [ORIGIN], host: "192.168.1.20", port: 43821
  }), /TLS/);
  assert.throws(() => createLocalGatewayServer({
    handler, sessionAuthority: authority,
    allowedOrigins: [ORIGIN], host: "0.0.0.0", port: 43821
  }), /wildcard/);
});

test("local session authority rejects wildcard origins and invalid capability scopes", () => {
  assert.throws(() => createLocalSessionAuthority({ allowedOrigins: ["*"] }), /Origin invalide/);
  const authority = createLocalSessionAuthority({ allowedOrigins: [ORIGIN] });
  assert.throws(() => authority.issuePairingCode({
    origin: ORIGIN, scopes: ["LLM"]
  }), /Identifiant de capacité/);
});


test("pairing a new session for the same origin invalidates the previous session", () => {
  const authority = createLocalSessionAuthority({ allowedOrigins: [ORIGIN] });
  const firstPairing = authority.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference"] });
  const first = authority.pair({ code: firstPairing.code, origin: ORIGIN });
  const secondPairing = authority.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference"] });
  const second = authority.pair({ code: secondPairing.code, origin: ORIGIN });
  const oldRequest = new Request("https://gateway.local/v1/manifest", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + first.sessionToken }
  });
  const newRequest = new Request("https://gateway.local/v1/manifest", {
    headers: { Origin: ORIGIN, Authorization: "Bearer " + second.sessionToken }
  });
  assert.equal(authority.authenticateRequest(oldRequest), null);
  assert.notEqual(authority.authenticateRequest(newRequest), null);
});

test("session revocation is bound to the exact paired origin", () => {
  const other = "https://other.example";
  const authority = createLocalSessionAuthority({
    allowedOrigins: [ORIGIN, other],
    maxSessionTtlMs: 60_000
  });
  const pairing = authority.issuePairingCode({ origin: ORIGIN, scopes: ["llm-inference"] });
  const session = authority.pair({ code: pairing.code, origin: ORIGIN });
  assert.equal(authority.revokeSession(session.sessionToken, other), false);
  const fromOtherOrigin = new Request("https://gateway.local/v1/manifest", {
    headers: { Origin: other, Authorization: "Bearer " + session.sessionToken }
  });
  assert.equal(authority.authenticateRequest(fromOtherOrigin), null);
  assert.equal(authority.revokeSession(session.sessionToken, ORIGIN), true);
});
