import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";
import { createLocalParticipantIdentity, createProjectIdentity, createSessionIdentityProof } from "../src/collaboration/identity-vault.js";
import {
  issueAccessGrant, verifyAccessGrant, issueAccessRevocation, verifyAccessRevocation,
  saveAccessGrant, saveAccessRevocation, loadProjectAccessRecords, authorizeProjectPeer,
  createProjectAccessPolicy
} from "../src/collaboration/access-policy.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const roles = [
  { id: "owner", label: "Propriétaire", permissions: ["read", "write", "invite", "manage_members"] },
  { id: "editor", label: "Éditeur", permissions: ["read", "write", "comment"] },
  { id: "viewer", label: "Lecteur", permissions: ["read"] }
];

async function withDatabase(run) {
  const name = "access-test-" + crypto.randomUUID();
  const productId = "org.ric.access-test";
  const db = await openPaillasseDatabase({ name });
  try { await run(db, productId); }
  finally {
    db.close();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
}

test("issues, verifies, persists and revokes a role-scoped access grant", async () => {
  await withDatabase(async (db, productId) => {
    const projectId = "project-a";
    const owner = await createProjectIdentity(db, productId, projectId);
    const member = await createLocalParticipantIdentity(db, productId);
    const grant = await issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey, roleId: "editor", roles
    });
    const checked = await verifyAccessGrant(grant, { projectId, ownerPublicKey: owner.publicKey, roles });
    assert.equal(checked.valid, true);
    assert.deepEqual(checked.permissions, ["comment", "read", "write"]);
    assert.equal(await saveAccessGrant(db, productId, grant), true);
    assert.equal(await saveAccessGrant(db, productId, grant), false);
    assert.equal((await loadProjectAccessRecords(db, productId, projectId)).grants.length, 1);

    const sessionPublicKey = "a".repeat(64);
    const signalingSessionId = crypto.randomUUID();
    const identityProof = await createSessionIdentityProof({ identity: member, projectId, sessionPublicKey, signalingSessionId });
    const context = { identityProof, accessGrant: grant, signalingSessionId };
    const policy = createProjectAccessPolicy({ database: db, productId, projectId, ownerPublicKey: owner.publicKey, roles });
    const allowed = await policy({ peerId: sessionPublicKey, context });
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.roleId, "editor");

    const revocation = await issueAccessRevocation({ projectIdentity: owner, projectId, grant, reason: "Fin de collaboration" });
    assert.equal(await verifyAccessRevocation(revocation, { projectId, ownerPublicKey: owner.publicKey }), true);
    assert.equal(await saveAccessRevocation(db, productId, revocation), true);
    assert.equal(await saveAccessRevocation(db, productId, revocation), false);
    const denied = await authorizeProjectPeer({
      database: db, productId, projectId, ownerPublicKey: owner.publicKey, roles,
      peerId: sessionPublicKey, context
    });
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, "grant-revoked");
  });
});

test("the project root key is the only way to obtain the owner role", async () => {
  await withDatabase(async (db, productId) => {
    const projectId = "project-owner";
    const owner = await createProjectIdentity(db, productId, projectId);
    const sessionPublicKey = "b".repeat(64);
    const signalingSessionId = crypto.randomUUID();
    const identityProof = await createSessionIdentityProof({ identity: owner, projectId, sessionPublicKey, signalingSessionId });
    const decision = await authorizeProjectPeer({
      database: db, productId, projectId, ownerPublicKey: owner.publicKey, roles,
      peerId: sessionPublicKey, context: { identityProof, signalingSessionId }
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.roleId, "owner");
    assert.ok(decision.permissions.includes("manage_members"));
  });
});

test("rejects altered, expired and over-privileged grants", async () => {
  await withDatabase(async (db, productId) => {
    const projectId = "project-guard";
    const owner = await createProjectIdentity(db, productId, projectId);
    const member = await createLocalParticipantIdentity(db, productId);
    const now = Date.now();
    const grant = await issueAccessGrant({ projectIdentity: owner, projectId, subjectPublicKey: member.publicKey, roleId: "viewer", roles, now });
    const tampered = { ...grant, permissions: ["read", "write"] };
    assert.equal((await verifyAccessGrant(tampered, { projectId, ownerPublicKey: owner.publicKey, roles, now })).valid, false);
    const expiring = await issueAccessGrant({ projectIdentity: owner, projectId, subjectPublicKey: member.publicKey, roleId: "viewer", roles, expiresAt: now + 1000, now });
    assert.equal((await verifyAccessGrant(expiring, { projectId, ownerPublicKey: owner.publicKey, roles, now: now + 2000 })).valid, false);
    await assert.rejects(() => issueAccessGrant({ projectIdentity: owner, projectId, subjectPublicKey: member.publicKey, roleId: "owner", roles }), /réservé au propriétaire/);
  });
});
