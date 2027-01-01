import test from "node:test";
import assert from "node:assert/strict";
import { createNetworkCapabilityHandlers } from "../src/network-capability-handlers.mjs";

const principal = { identityId: "participant:authenticated", groups: ["lab"] };

test("server-side discovery handler returns validated relay configuration for an authenticated principal", async () => {
  let receivedPrincipal;
  const handlers = createNetworkCapabilityHandlers({
    getPeerDiscoveryRelays: async ({ principal: value }) => {
      receivedPrincipal = value;
      return { relays: ["wss://relay.example"], expiresAt: 20_000 };
    },
    issueTurnCredentials: async () => ({
      iceServers: [{ urls: "turns:turn.example:5349?transport=tcp", username: "u", credential: "p" }],
      expiresAt: 20_000
    }),
    now: () => 10_000
  });
  const result = await handlers["peer-discovery"].invoke({
    operation: "get-relays", input: {}, principal
  });
  assert.equal(receivedPrincipal, principal);
  assert.deepEqual(result.relays, ["wss://relay.example"]);
});

test("TURN credentials are minted per principal and returned with bounded expiry", async () => {
  let receivedPrincipal;
  const handlers = createNetworkCapabilityHandlers({
    getPeerDiscoveryRelays: async () => ({
      relays: ["wss://relay.example"], expiresAt: 20_000
    }),
    issueTurnCredentials: async ({ principal: value }) => {
      receivedPrincipal = value;
      return {
        iceServers: [{
          urls: ["turn:turn.example:3478?transport=udp"],
          username: "temporary", credential: "secret"
        }],
        expiresAt: 20_000
      };
    },
    now: () => 10_000
  });
  const result = await handlers["turn-relay"].invoke({
    operation: "get-ice-servers", input: {}, principal
  });
  assert.equal(receivedPrincipal, principal);
  assert.equal(result.iceServers[0].credential, "secret");
  assert.equal(result.expiresAt, 20_000);
});

test("network handlers reject missing identity, arbitrary client input and unknown operations", async () => {
  const handlers = createNetworkCapabilityHandlers({
    getPeerDiscoveryRelays: async () => ({
      relays: ["wss://relay.example"], expiresAt: 20_000
    }),
    issueTurnCredentials: async () => ({
      iceServers: [{ urls: "turn:turn.example", username: "u", credential: "p" }],
      expiresAt: 20_000
    }),
    now: () => 10_000
  });
  await assert.rejects(handlers["peer-discovery"].invoke({
    operation: "get-relays", input: {}, principal: null
  }), /identité authentifiée/);
  await assert.rejects(handlers["peer-discovery"].invoke({
    operation: "get-relays", input: { relays: ["wss://attacker.example"] }, principal
  }), /aucun paramètre client/);
  await assert.rejects(handlers["turn-relay"].invoke({
    operation: "get-relays", input: {}, principal
  }), /Opération turn-relay inconnue/);
});

test("network handlers reject aborted requests before issuing credentials", async () => {
  let calls = 0;
  const handlers = createNetworkCapabilityHandlers({
    getPeerDiscoveryRelays: async () => {
      calls++;
      return { relays: ["wss://relay.example"], expiresAt: 20_000 };
    },
    issueTurnCredentials: async () => {
      calls++;
      return { iceServers: [], expiresAt: 20_000 };
    },
    now: () => 10_000
  });
  await assert.rejects(handlers["turn-relay"].invoke({
    operation: "get-ice-servers", input: {}, principal,
    signal: { aborted: true }
  }), /Requête annulée/);
  assert.equal(calls, 0);
});

test("discovery-only and TURN-only gateways expose independent capabilities", async () => {
  const discoveryOnly = createNetworkCapabilityHandlers({
    getPeerDiscoveryRelays: async () => ({
      relays: ["wss://relay.example"], expiresAt: 20_000
    }),
    now: () => 10_000
  });
  assert.deepEqual(Object.keys(discoveryOnly), ["peer-discovery"]);
  assert.deepEqual((await discoveryOnly["peer-discovery"].invoke({
    operation: "get-relays", input: {}, principal
  })).relays, ["wss://relay.example"]);

  const turnOnly = createNetworkCapabilityHandlers({
    issueTurnCredentials: async () => ({
      iceServers: [{ urls: "turns:turn.example", username: "u", credential: "p" }],
      expiresAt: 20_000
    }),
    now: () => 10_000
  });
  assert.deepEqual(Object.keys(turnOnly), ["turn-relay"]);
  assert.equal((await turnOnly["turn-relay"].invoke({
    operation: "get-ice-servers", input: {}, principal
  })).iceServers[0].credential, "p");
});
