import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  openProductDatabase, closeProductDatabase
} from "../src/storage/indexeddb.js";
import {
  createLocalParticipantIdentity, createProjectIdentity,
  createSessionIdentityProof
} from "../src/collaboration/identity-vault.js";
import {
  issueAccessGrant, verifyAccessGrant, issueAccessRevocation,
  verifyAccessRevocation, saveAccessGrant, saveAccessRevocation,
  loadProjectAccessRecords, authorizeProjectPeer, createProjectAccessPolicy
} from "../src/collaboration/access-policy.js";

const testId = () => "access-test-" + globalThis.crypto.randomUUID();
const roles = [
  { id: "owner", label: "Owner", permissions: ["read", "write", "invite", "manage_members"] },
  { id: "editor", label: "Editor", permissions: ["read", "write", "comment"] },
  { id: "viewer", label: "Viewer", permissions: ["read"] }
];

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("La suppression de la base de test est bloquée."));
  });
}

async function withDatabase(callback) {
  const productId = testId();
  const database = await openProductDatabase({ productId });
  try { await callback(database, productId); }
  finally {
    closeProductDatabase(database);
    await deleteDatabase("paillasse-" + productId);
  }
}

test("issues, verifies, persists and revokes a role-scoped access grant", async () => {
  await withDatabase(async (database, projectId) => {
    const owner = await createProjectIdentity(database, projectId);
    const member = await createLocalParticipantIdentity(database);
    const grant = await issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey,
      roleId: "editor", roles
    });
    const checked = await verifyAccessGrant(grant, {
      projectId, ownerPublicKey: owner.publicKey, roles
    });
    assert.equal(checked.valid, true);
    assert.deepEqual(checked.permissions, ["comment", "read", "write"]);

    assert.equal(await saveAccessGrant(database, grant), true);
    assert.equal(await saveAccessGrant(database, grant), false);
    assert.equal((await loadProjectAccessRecords(database, projectId)).grants.length, 1);

    const sessionPublicKey = "a".repeat(64);
    const signalingSessionId = globalThis.crypto.randomUUID();
    const identityProof = await createSessionIdentityProof({
      identity: member, projectId, sessionPublicKey, signalingSessionId
    });
    const context = { identityProof, accessGrant: grant, signalingSessionId };
    const decision = await authorizeProjectPeer({
      database, projectId, ownerPublicKey: owner.publicKey, roles,
      peerId: sessionPublicKey, context
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.roleId, "editor");
    assert.deepEqual(decision.permissions, ["comment", "read", "write"]);

    const policy = createProjectAccessPolicy({
      database, projectId, ownerPublicKey: owner.publicKey, roles
    });
    assert.equal((await policy({ peerId: sessionPublicKey, context })).allowed, true);

    const revocation = await issueAccessRevocation({
      projectIdentity: owner, projectId, grant, reason: "Fin de collaboration"
    });
    assert.equal(await verifyAccessRevocation(revocation, {
      projectId, ownerPublicKey: owner.publicKey
    }), true);
    assert.equal(await saveAccessRevocation(database, revocation), true);
    assert.equal(await saveAccessRevocation(database, revocation), false);
    const revokedDecision = await authorizeProjectPeer({
      database, projectId, ownerPublicKey: owner.publicKey, roles,
      peerId: sessionPublicKey, context
    });
    assert.equal(revokedDecision.allowed, false);
    assert.equal(revokedDecision.reason, "grant-revoked");
  });
});

test("recognizes the project owner from the root key without a member grant", async () => {
  await withDatabase(async (database, projectId) => {
    const owner = await createProjectIdentity(database, projectId);
    const sessionPublicKey = "b".repeat(64);
    const signalingSessionId = globalThis.crypto.randomUUID();
    const identityProof = await createSessionIdentityProof({
      identity: owner, projectId, sessionPublicKey, signalingSessionId
    });
    const decision = await authorizeProjectPeer({
      database, projectId, ownerPublicKey: owner.publicKey, roles,
      peerId: sessionPublicKey,
      context: { identityProof, signalingSessionId }
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.roleId, "owner");
    assert.ok(decision.permissions.includes("manage_members"));
  });
});

test("rejects tampered, expired, mismatched and over-privileged grants", async () => {
  await withDatabase(async (database, projectId) => {
    const owner = await createProjectIdentity(database, projectId);
    const member = await createLocalParticipantIdentity(database);
    const now = Date.now();
    const grant = await issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey,
      roleId: "viewer", roles, now
    });
    const tampered = { ...grant, permissions: ["read", "write"] };
    assert.equal((await verifyAccessGrant(tampered, {
      projectId, ownerPublicKey: owner.publicKey, roles, now
    })).valid, false);
    assert.equal((await verifyAccessGrant(grant, {
      projectId: "other-project", ownerPublicKey: owner.publicKey, roles, now
    })).valid, false);

    const expiring = await issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey,
      roleId: "viewer", roles, expiresAt: now + 1000, now
    });
    assert.equal((await verifyAccessGrant(expiring, {
      projectId, ownerPublicKey: owner.publicKey, roles, now: now + 2000
    })).valid, false);

    await assert.rejects(() => issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey,
      roleId: "owner", roles
    }), /réservé au propriétaire/);
    await assert.rejects(() => issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey,
      roleId: "viewer", roles, permissions: ["read", "write"]
    }), /dépassent celles du rôle/);
  });
});

test("rejects a session proof presented under another ephemeral Nostr key", async () => {
  await withDatabase(async (database, projectId) => {
    const owner = await createProjectIdentity(database, projectId);
    const member = await createLocalParticipantIdentity(database);
    const grant = await issueAccessGrant({
      projectIdentity: owner, projectId, subjectPublicKey: member.publicKey,
      roleId: "editor", roles
    });
    const signalingSessionId = globalThis.crypto.randomUUID();
    const identityProof = await createSessionIdentityProof({
      identity: member, projectId, sessionPublicKey: "c".repeat(64), signalingSessionId
    });
    const decision = await authorizeProjectPeer({
      database, projectId, ownerPublicKey: owner.publicKey, roles,
      peerId: "d".repeat(64),
      context: { identityProof, accessGrant: grant, signalingSessionId }
    });
    assert.equal(decision.allowed, false);
  });
});
