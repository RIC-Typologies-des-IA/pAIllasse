import test from "node:test";
import assert from "node:assert/strict";
import {
  createInvitation, renewInvitation, buildInvitationUrl,
  parseInvitationUrl, parseInvitationToken
} from "../src/collaboration/invitation.js";

const relays = ["wss://relay.example", "wss://relay-two.example"];

test("creates a renewable invitation whose bearer secret stays in the URL fragment", () => {
  const invitation = createInvitation({
    projectId: "project-42", relays, lifetimeSeconds: 3600
  });
  const url = buildInvitationUrl("https://lab.example/paillasse/", invitation);
  const parsed = parseInvitationUrl(url);

  assert.equal(parsed.projectId, "project-42");
  assert.equal(parsed.invitationId, invitation.invitationId);
  assert.deepEqual(parsed.relays, ["wss://relay.example/", "wss://relay-two.example/"]);
  assert.deepEqual(parsed.secret, invitation.secret);
  assert.match(new URL(url).hash, /^#paillasse-invite=/);
  assert.equal(new URL(url).searchParams.has("invite"), false);
});

test("renewal keeps the durable project identity but rotates invitation id and secret", () => {
  const first = createInvitation({ projectId: "project-42", relays });
  const renewed = renewInvitation({ projectId: "project-42", relays });
  assert.equal(renewed.projectId, first.projectId);
  assert.notEqual(renewed.invitationId, first.invitationId);
  assert.notDeepEqual(renewed.secret, first.secret);
});

test("rejects expired and malformed invitation tokens", () => {
  const invitation = createInvitation({
    projectId: "project-expiry", relays, lifetimeSeconds: 60, now: 1_000_000
  });
  assert.throws(() => parseInvitationToken(invitation.token, { now: invitation.expiresAt }), /invalides ou expirées/);
  assert.throws(() => parseInvitationToken("%%%not-base64%%%"), /base64url invalide/);
  assert.throws(() => parseInvitationUrl("https://lab.example/paillasse/"), /fragment d'invitation/);
});

test("requires secure relay and application URLs", () => {
  assert.throws(() => createInvitation({ projectId: "project-42", relays: ["ws://relay.example"] }), /WSS/);
  assert.throws(() => createInvitation({ projectId: "project-42", relays: ["wss://user:pass@relay.example"] }), /WSS/);
  assert.throws(() => createInvitation({ projectId: "project-42", relays: ["wss://relay.example/?token=x"] }), /WSS/);
  const invitation = createInvitation({ projectId: "project-42", relays });
  assert.throws(() => buildInvitationUrl("http://public.example/app", invitation), /HTTPS ou localhost/);
});

test("enforces configured invitation lifetime bounds", () => {
  assert.throws(() => createInvitation({ projectId: "project-42", relays, lifetimeSeconds: 30 }), /Durée/);
  assert.throws(() => createInvitation({ projectId: "project-42", relays, lifetimeSeconds: 31 * 86400 }), /Durée/);
});
