import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase, getProject, putProject } from "../src/storage/indexeddb.js";
import { createLocalParticipantIdentity, createSessionIdentityProof } from "../src/collaboration/identity-vault.js";
import { authorizeProjectPeer } from "../src/collaboration/access-policy.js";
import {
  createLocalProject, createProjectRoomInvitation, createProjectSharePackage, acceptProjectSharePackage,
  listLocalProjects, listProjectMembers, revokeProjectMember
} from "../src/documents/project-space.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

async function withDatabases(run) {
  const productId = "org.ric.project-space-test";
  const names = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()].map(id => "project-space-" + id);
  const databases = await Promise.all(names.map(name => openPaillasseDatabase({ name })));
  try { await run(databases, productId); }
  finally {
    for (let index = 0; index < databases.length; index++) {
      databases[index].close();
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(names[index]);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
      });
    }
  }
}

test("creates a local project and issues a signed, identity-bound invitation package", async () => {
  await withDatabases(async ([ownerDb, guestDb], productId) => {
    const guestIdentity = await createLocalParticipantIdentity(guestDb, productId);
    const project = await createLocalProject(ownerDb, productId, {
      title: "Atelier collaboratif",
      description: "Document de travail partagé.",
      relays: ["wss://relay.example", "wss://relay-two.example"]
    });
    assert.equal(project.localRoleId, "owner");
    assert.equal(project.catalogInitialized, false);
    assert.equal(project.documentInitialized, false);
    const shared = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: guestIdentity.publicKey,
      baseUrl: "https://lab.example/paillasse/",
      roleId: "editor"
    });
    const parsed = JSON.parse(shared.packageText);
    assert.equal(parsed.accessGrant.grantId, shared.grant.grantId);
    assert.match(parsed.invitationUrl, /^https:\/\/lab\.example/);
    assert.equal(shared.grant.roleId, "editor");
    assert.ok(shared.grant.signature);
    assert.equal(shared.invitation.projectId, project.id);
    assert.equal(shared.invitation.secret.byteLength, 32);
  });
});

test("accepts only a valid grant addressed to the local identity and never stores bearer invitation secrets", async () => {
  await withDatabases(async ([ownerDb, guestDb], productId) => {
    const guestIdentity = await createLocalParticipantIdentity(guestDb, productId);
    const project = await createLocalProject(ownerDb, productId, {
      title: "Projet privé", relays: ["wss://relay.example"]
    });
    const share = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: guestIdentity.publicKey,
      baseUrl: "https://lab.example/"
    });
    const accepted = await acceptProjectSharePackage(guestDb, productId, share.packageText);
    assert.equal(accepted.project.id, project.id);
    assert.equal(accepted.project.localRoleId, "editor");
    assert.equal(accepted.project.catalogInitialized, false);
    assert.deepEqual(accepted.invitation.secret, share.invitation.secret);
    const stored = await getProject(guestDb, productId, project.id);
    assert.equal(Object.hasOwn(stored, "invitationSecret"), false);
    assert.equal(Object.hasOwn(stored, "secret"), false);
    assert.equal(stored.accessGrant.grantId, share.grant.grantId);
    assert.equal((await listLocalProjects(guestDb, productId)).length, 1);
    accepted.invitation.secret.fill(0);
  });
});

test("rejects grants for another identity, altered grants and project identity collisions", async () => {
  await withDatabases(async ([ownerDb, guestDb], productId) => {
    const intended = await createLocalParticipantIdentity(guestDb, productId);
    const project = await createLocalProject(ownerDb, productId, {
      title: "Projet sécurisé", relays: ["wss://relay.example"]
    });
    const share = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: intended.publicKey, baseUrl: "https://lab.example/"
    });
    const altered = { ...share.grant, permissions: ["read", "write", "manage_members"] };
    const alteredPackage = JSON.stringify({ invitationUrl: share.url, accessGrant: altered });
    await assert.rejects(() => acceptProjectSharePackage(guestDb, productId, alteredPackage), /grant d'accès est invalide/);
    const otherDb = await openPaillasseDatabase({ name: "project-space-other-" + crypto.randomUUID() });
    try {
      await createLocalParticipantIdentity(otherDb, productId);
      await assert.rejects(() => acceptProjectSharePackage(otherDb, productId, share.packageText), /autre identité participante/);
    } finally { otherDb.close(); }
  });
});


test("rejects insecure, duplicate and excessive project relay configurations", async () => {
  await withDatabases(async ([ownerDb], productId) => {
    await assert.rejects(() => createLocalProject(ownerDb, productId, {
      title: "Relais invalide", relays: ["ws://relay.example"]
    }), /WSS/);
    await assert.rejects(() => createLocalProject(ownerDb, productId, {
      title: "Relais dupliqués", relays: ["wss://relay.example", "wss://relay.example/"]
    }), /uniques/);
    await assert.rejects(() => createLocalProject(ownerDb, productId, {
      title: "Trop de relais", relays: Array.from({ length: 9 }, (_, index) => "wss://relay-" + index + ".example")
    }), /huit relais/);
  });
});


test("lists signed project members and revokes their access idempotently", async () => {
  await withDatabases(async ([ownerDb, guestDb], productId) => {
    const guestIdentity = await createLocalParticipantIdentity(guestDb, productId);
    const project = await createLocalProject(ownerDb, productId, {
      title: "Projet avec membres", relays: ["wss://relay.example"]
    });
    const share = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: guestIdentity.publicKey, baseUrl: "https://lab.example/"
    });
    const membersBefore = await listProjectMembers(ownerDb, productId, project.id);
    assert.equal(membersBefore.length, 1);
    assert.equal(membersBefore[0].status, "active");
    assert.equal(membersBefore[0].roleId, "editor");

    const first = await revokeProjectMember(ownerDb, productId, project.id, share.grant.grantId, {
      reason: "Fin de la collaboration"
    });
    const second = await revokeProjectMember(ownerDb, productId, project.id, share.grant.grantId);
    assert.equal(first.revoked, true);
    assert.equal(second.revoked, false);
    assert.equal(second.revocation.revocationId, first.revocation.revocationId);

    const membersAfter = await listProjectMembers(ownerDb, productId, project.id);
    assert.equal(membersAfter[0].status, "revoked");
    const sessionPublicKey = "a".repeat(64);
    const signalingSessionId = crypto.randomUUID();
    const identityProof = await createSessionIdentityProof({
      identity: guestIdentity, projectId: project.id, sessionPublicKey, signalingSessionId
    });
    const decision = await authorizeProjectPeer({
      database: ownerDb, productId, projectId: project.id,
      ownerPublicKey: project.ownerPublicKey, roles: project.roles,
      peerId: sessionPublicKey,
      context: { identityProof, accessGrant: share.grant, signalingSessionId }
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, "grant-revoked");
  });
});


test("multiple participant grants reuse the same ephemeral room invitation", async () => {
  await withDatabases(async ([ownerDb, firstGuestDb, secondGuestDb], productId) => {
    const firstIdentity = await createLocalParticipantIdentity(firstGuestDb, productId);
    const secondIdentity = await createLocalParticipantIdentity(secondGuestDb, productId);
    const project = await createLocalProject(ownerDb, productId, {
      title: "Salle multi-membres", relays: ["wss://relay.example"]
    });
    const firstPackage = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: firstIdentity.publicKey, baseUrl: "https://lab.example/"
    });
    const secondPackage = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: secondIdentity.publicKey,
      baseUrl: "https://lab.example/",
      invitation: firstPackage.invitation
    });
    assert.equal(secondPackage.url, firstPackage.url);
    assert.equal(secondPackage.invitation, firstPackage.invitation);
    assert.notEqual(secondPackage.grant.grantId, firstPackage.grant.grantId);
    const firstAccepted = await acceptProjectSharePackage(firstGuestDb, productId, firstPackage.packageText);
    const secondAccepted = await acceptProjectSharePackage(secondGuestDb, productId, secondPackage.packageText);
    assert.equal(firstAccepted.project.id, project.id);
    assert.equal(secondAccepted.project.id, project.id);
    assert.deepEqual(firstAccepted.invitation.secret, secondAccepted.invitation.secret);
    firstAccepted.invitation.secret.fill(0);
    secondAccepted.invitation.secret.fill(0);
  });
});

test("adds presenter capability to legacy projects in memory without rewriting their stored roles", async () => {
  await withDatabases(async ([ownerDb, guestDb], productId) => {
    const guestIdentity = await createLocalParticipantIdentity(guestDb, productId);
    const project = await createLocalProject(ownerDb, productId, { title: "Projet historique", relays: ["wss://relay.example"] });
    const oldRoles = project.roles.filter(role => role.id !== "presenter").map(role => role.id === "owner"
      ? { ...role, permissions: role.permissions.filter(permission => permission !== "present") } : role);
    await putProject(ownerDb, productId, { ...project, roles: oldRoles });
    const listed = (await listLocalProjects(ownerDb, productId))[0];
    assert.ok(listed.roles.find(role => role.id === "owner").permissions.includes("present"));
    assert.deepEqual(listed.roles.find(role => role.id === "presenter").permissions, ["read", "present"]);
    const invitation = await createProjectRoomInvitation(ownerDb, productId, project.id);
    const share = await createProjectSharePackage(ownerDb, productId, project.id, {
      participantPublicKey: guestIdentity.publicKey, baseUrl: "https://lab.example/", roleId: "presenter", invitation
    });
    assert.deepEqual(share.grant.permissions, ["present", "read"]);
    assert.equal(share.grant.permissions.includes("write"), false);
    const accepted = await acceptProjectSharePackage(guestDb, productId, share.packageText);
    assert.equal(accepted.project.localRoleId, "presenter");
    const stored = await getProject(ownerDb, productId, project.id);
    assert.equal(stored.roles.some(role => role.id === "presenter"), false);
    assert.equal(stored.roles.find(role => role.id === "owner").permissions.includes("present"), false);
    invitation.secret.fill(0); accepted.invitation.secret.fill(0);
  });
});
