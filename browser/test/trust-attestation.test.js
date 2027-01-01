import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { openPaillasseDatabase, listOperations } from "../src/storage/indexeddb.js";
import { createProjectIdentity, createLocalParticipantIdentity } from "../src/collaboration/identity-vault.js";
import {
  issueTrustAttestation, verifyTrustAttestation,
  saveTrustAttestation, listTrustAttestations
} from "../src/collaboration/trust-attestation.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

async function withDatabase(run) {
  const name = "trust-test-" + crypto.randomUUID();
  const productId = "org.ric.trust-test";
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

test("issues a signed trust attestation bound to the presented session and verifies it", async () => {
  await withDatabase(async (db, productId) => {
    const now = Date.now();
    const owner = await createProjectIdentity(db, productId, "project-a");
    const subject = await createLocalParticipantIdentity(db, productId);
    const challenge = {
      version: 1, projectId: "project-a", nonce: crypto.randomUUID(),
      sessionPublicKey: "a".repeat(64), issuedAt: now - 1000
    };
    const attestation = await issueTrustAttestation({
      projectIdentity: owner, projectId: "project-a",
      subjectPublicKey: subject.publicKey, method: "video-call",
      methodDetail: "Reconnaissance via canal préexistant",
      challenge, scope: "project", expiresAt: now + 60_000, now
    });
    const verified = await verifyTrustAttestation(attestation, {
      projectId: "project-a", ownerPublicKey: owner.publicKey,
      subjectPublicKey: subject.publicKey, sessionPublicKey: challenge.sessionPublicKey, now
    });
    assert.equal(verified.valid, true);
    assert.equal(verified.method, "video-call");
  });
});

test("rejects session substitution, expired attestations and tampering", async () => {
  await withDatabase(async (db, productId) => {
    const now = Date.now();
    const owner = await createProjectIdentity(db, productId, "project-a");
    const subject = await createLocalParticipantIdentity(db, productId);
    const challenge = {
      version: 1, projectId: "project-a", nonce: crypto.randomUUID(),
      sessionPublicKey: "b".repeat(64), issuedAt: now - 100
    };
    const attestation = await issueTrustAttestation({
      projectIdentity: owner, projectId: "project-a",
      subjectPublicKey: subject.publicKey, method: "in-person-qr",
      challenge, expiresAt: now + 1000, now
    });
    assert.equal((await verifyTrustAttestation(attestation, {
      projectId: "project-a", ownerPublicKey: owner.publicKey,
      sessionPublicKey: "c".repeat(64), now
    })).reason, "session-key-mismatch");
    assert.equal((await verifyTrustAttestation(attestation, {
      projectId: "project-a", ownerPublicKey: owner.publicKey, now
    })).reason, "session-key-required");
    assert.equal((await verifyTrustAttestation(attestation, {
      projectId: "project-a", ownerPublicKey: owner.publicKey,
      sessionPublicKey: challenge.sessionPublicKey, now, maxFutureSkewMs: -1
    })).reason, "invalid-clock-skew");
    assert.equal((await verifyTrustAttestation(attestation, {
      projectId: "project-a", ownerPublicKey: owner.publicKey,
      sessionPublicKey: challenge.sessionPublicKey, now: now + 2000
    })).reason, "invalid-attestation-fields");
    const tampered = { ...attestation, method: "video-call" };
    assert.equal((await verifyTrustAttestation(tampered, {
      projectId: "project-a", ownerPublicKey: owner.publicKey,
      sessionPublicKey: challenge.sessionPublicKey, now
    })).reason, "invalid-attestation-signature");
  });
});

test("does not accept an attestation as an access grant and persists it idempotently", async () => {
  await withDatabase(async (db, productId) => {
    const now = Date.now();
    const owner = await createProjectIdentity(db, productId, "project-a");
    const subject = await createLocalParticipantIdentity(db, productId);
    const attestation = await issueTrustAttestation({
      projectIdentity: owner, projectId: "project-a", subjectPublicKey: subject.publicKey,
      method: "independent-channel",
      challenge: {
        version: 1, projectId: "project-a", nonce: crypto.randomUUID(),
        sessionPublicKey: "d".repeat(64), issuedAt: now - 100
      },
      expiresAt: now + 60_000, now
    });
    assert.equal(attestation.kind, "trust-attestation");
    assert.equal(await saveTrustAttestation(db, productId, attestation), true);
    assert.equal(await saveTrustAttestation(db, productId, attestation), false);
    assert.equal((await listTrustAttestations(db, productId, "project-a")).length, 1);
    const operations = await listOperations(db, productId, "project-a");
    assert.equal(operations.some(item => item.type === "access.grant"), false);
  });
});

test("rejects unknown verification methods and stale challenges", async () => {
  await withDatabase(async (db, productId) => {
    const now = Date.now();
    const owner = await createProjectIdentity(db, productId, "project-a");
    const subject = await createLocalParticipantIdentity(db, productId);
    const base = {
      projectIdentity: owner, projectId: "project-a",
      subjectPublicKey: subject.publicKey,
      challenge: {
        version: 1, projectId: "project-a", nonce: crypto.randomUUID(),
        sessionPublicKey: "e".repeat(64), issuedAt: now - 10 * 60 * 1000
      },
      expiresAt: now + 60_000, now
    };
    await assert.rejects(() => issueTrustAttestation({ ...base, method: "magic" }), /Méthode/);
    await assert.rejects(() => issueTrustAttestation({ ...base, method: "video-call" }), /défi/);
  });
});
