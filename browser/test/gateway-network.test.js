import test from "node:test";
import assert from "node:assert/strict";
import { createGatewayBackedNostrSignalingSession } from "../src/collaboration/gateway-network.js";

test("loads the Nostr relay catalogue from the independently routed peer-discovery gateway", async () => {
  const calls = [];
  const relayUrls = [];
  const router = {
    async invoke(capabilityId, request) {
      calls.push({ capabilityId, request });
      return {
        result: {
          protocol: "nostr",
          relays: ["wss://relay-one.example", "wss://relay-two.example"],
          expiresAt: Date.now() + 60_000
        }
      };
    }
  };
  const pool = {
    subscribe(relays, filter, callbacks) {
      relayUrls.push(...relays);
      assert.deepEqual(filter.kinds, [20000]);
      callbacks.oneose();
      return { close() {} };
    },
    publish() { return []; }
  };
  const secretKey = new Uint8Array(32);
  secretKey[31] = 1;
  const session = await createGatewayBackedNostrSignalingSession({
    router,
    projectId: "project:one",
    inviteSecret: new Uint8Array(32).fill(7),
    secretKey,
    pool,
    readyTimeoutMs: 1000
  });
  try {
    assert.equal(calls[0].capabilityId, "peer-discovery");
    assert.equal(calls[0].request.operation, "get-relays");
    assert.deepEqual(relayUrls, ["wss://relay-one.example", "wss://relay-two.example"]);
    assert.ok(session.discoveryExpiresAt > Date.now());
  } finally {
    session.close();
  }
});
