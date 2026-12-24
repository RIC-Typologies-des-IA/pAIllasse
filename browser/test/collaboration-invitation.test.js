import test from "node:test";
import assert from "node:assert/strict";
import {
  createInvitation,
  decodeBase64Url,
  encodeBase64Url,
  generateNostrIdentity,
  parseInvitationToken,
  parseInvitationUrl,
  validateRelayUrls
} from "../src/collaboration/invitation.js";

test("creates a renewable invitation without changing durable project identity", async () => {
  const host = generateNostrIdentity();
  const first = await createInvitation({
    projectId: "project-durable-123",
    hostSecretKey: host.secretKey,
    relays: ["wss://relay.example"],
    baseUrl: "https://app.example/index.html",
    now: 1700000000000
  });
  const second = await createInvitation({
    projectId: "project-durable-123",
    hostSecretKey: host.secretKey,
    relays: ["wss://relay.example"],
    baseUrl: "https://app.example/index.html",
    now: 1700000001000
  });
  assert.equal(first.invitation.projectId, second.invitation.projectId);
  assert.notEqual(first.invitation.topicHash, second.invitation.topicHash);
  assert.equal(first.invitation.hostPubkey, host.publicKey);
  assert.equal(new URL(first.url).search, "");
  assert.match(new URL(first.url).hash, /^#paillasse-invite=/);
  const parsed = await parseInvitationUrl(first.url);
  assert.equal(parsed.projectId, "project-durable-123");
  assert.equal(parsed.topicHash, first.invitation.topicHash);
});

test("rejects tampered invitation secrets and malformed tokens", async () => {
  const host = generateNostrIdentity();
  const created = await createInvitation({
    projectId: "project-1",
    hostSecretKey: host.secretKey,
    relays: ["wss://relay.example"],
    baseUrl: "https://app.example/",
    now: 1700000000000
  });
  const altered = JSON.parse(new TextDecoder().decode(decodeBase64Url(created.token)));
  altered.secret = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const tampered = encodeBase64Url(new TextEncoder().encode(JSON.stringify(altered)));
  await assert.rejects(() => parseInvitationToken(tampered), /ne correspond pas au secret/);
  await assert.rejects(() => parseInvitationToken("not-a-valid-token"), /illisible/);
});

test("accepts only secure, unique Nostr relay URLs", () => {
  assert.deepEqual(validateRelayUrls(["wss://relay.example"]), ["wss://relay.example"]);
  assert.throws(() => validateRelayUrls(["ws://relay.example"]), /Relais Nostr non autorisé/);
  assert.throws(() => validateRelayUrls(["wss://relay.example", "wss://relay.example/"]), /doublons/);
  assert.throws(() => validateRelayUrls(["wss://user:secret@relay.example"]), /Relais Nostr non autorisé/);
});
