import test from "node:test";
import assert from "node:assert/strict";
import {
  loadPeerDiscoveryConfiguration,
  loadTurnRelayConfiguration,
  normalizePeerDiscoveryConfiguration,
  normalizeTurnRelayConfiguration
} from "../src/gateways/network-capabilities.js";

test("loads peer-discovery relays and TURN credentials through independent capability routes", async () => {
  const calls = [];
  const router = {
    async invoke(capabilityId, request) {
      calls.push({ capabilityId, request });
      if (capabilityId === "peer-discovery") {
        return { result: { relays: ["wss://relay-a.example", "wss://relay-b.example"], expiresAt: 20_000 } };
      }
      if (capabilityId === "turn-relay") {
        return { result: {
          iceServers: [{
            urls: ["turns:turn.example:5349?transport=tcp"],
            username: "temporary-user",
            credential: "temporary-secret"
          }],
          expiresAt: 20_000
        } };
      }
      throw new Error("unexpected capability");
    }
  };
  const [discovery, turn] = await Promise.all([
    loadPeerDiscoveryConfiguration(router, { requestId: "discovery-request-1", now: 10_000 }),
    loadTurnRelayConfiguration(router, { requestId: "turn-request-0001", now: 10_000 })
  ]);
  assert.deepEqual(discovery.relays, ["wss://relay-a.example", "wss://relay-b.example"]);
  assert.equal(turn.iceServers[0].username, "temporary-user");
  assert.equal(turn.iceServers[0].credential, "temporary-secret");
  assert.deepEqual(calls.map(call => call.capabilityId).sort(), ["peer-discovery", "turn-relay"]);
  assert.equal(calls.find(call => call.capabilityId === "peer-discovery").request.operation, "get-relays");
  assert.equal(calls.find(call => call.capabilityId === "turn-relay").request.operation, "get-ice-servers");
});

test("rejects insecure or malformed discovery relay endpoints", () => {
  assert.throws(() => normalizePeerDiscoveryConfiguration({
    relays: ["ws://relay.example"], expiresAt: 20_000
  }, { now: 10_000 }), /WSS/);
  assert.throws(() => normalizePeerDiscoveryConfiguration({
    relays: ["wss://user:password@relay.example"], expiresAt: 20_000
  }, { now: 10_000 }), /WSS/);
  assert.throws(() => normalizePeerDiscoveryConfiguration({
    relays: [], expiresAt: 20_000
  }, { now: 10_000 }), /1 à 8/);
});

test("rejects expired or excessively long-lived discovery and TURN configurations", () => {
  assert.throws(() => normalizePeerDiscoveryConfiguration({
    relays: ["wss://relay.example"], expiresAt: 9_999
  }, { now: 10_000 }), /expirée/);
  assert.throws(() => normalizeTurnRelayConfiguration({
    iceServers: [{ urls: "turn:turn.example", username: "u", credential: "p" }],
    expiresAt: 10_000 + 25 * 60 * 60 * 1000
  }, { now: 10_000 }), /durée de validité/);
});

test("requires authenticated short-lived TURN credentials and TURN-only URLs", () => {
  assert.throws(() => normalizeTurnRelayConfiguration({
    iceServers: [{ urls: "stun:stun.example", username: "u", credential: "p" }],
    expiresAt: 20_000
  }, { now: 10_000 }), /turn: ou turns:/);
  assert.throws(() => normalizeTurnRelayConfiguration({
    iceServers: [{ urls: "turns:turn.example", username: "", credential: "p" }],
    expiresAt: 20_000
  }, { now: 10_000 }), /Identifiants TURN/);
});

test("rejects malformed router and request identifiers", async () => {
  await assert.rejects(loadPeerDiscoveryConfiguration(null), /routeur/);
  await assert.rejects(loadTurnRelayConfiguration({ invoke: async () => ({}) }, {
    requestId: "bad", now: 1
  }), /requestId/);
});
