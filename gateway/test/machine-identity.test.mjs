import test from "node:test";
import assert from "node:assert/strict";
import {
  createHash, generateKeyPairSync, sign
} from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEncryptedSecretVault } from "../src/secret-vault.mjs";
import {
  createGatewayMachineLinkRequest,
  acceptGatewayMachineLinkCertificate,
  createGatewayMachineIdentitySigner
} from "../src/machine-identity.mjs";
import { verifyMachineIdentityProof } from "../../browser/src/collaboration/machine-identity.js";

const canonicalJson = value => {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
};
const fingerprint = jwk => createHash("sha256").update(canonicalJson(jwk)).digest("hex");
const signPayload = (privateKey, payload) => sign("sha256", Buffer.from(canonicalJson(payload)), {
  key: privateKey, dsaEncoding: "ieee-p1363"
}).toString("base64url");

async function withVault(run) {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-machine-identity-"));
  const filePath = join(directory, "vault", "credentials.vault");
  const vault = createEncryptedSecretVault({ filePath, idleTimeoutMs: 0 });
  await vault.initialize("a-very-long-test-passphrase");
  try { await run(vault, filePath); }
  finally {
    vault.lock();
    await rm(directory, { recursive: true, force: true });
  }
}

function approve(request) {
  const identity = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    publicKeyEncoding: { format: "jwk" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  const identityId = "participant:" + fingerprint(identity.publicKey);
  const certificate = {
    protocol: "paillasse-machine-link", version: 1, type: "certificate",
    identityId, identityPublicKey: identity.publicKey, identityDisplayName: "Owner",
    machineId: request.machineId, machinePublicKey: request.machinePublicKey,
    requestNonce: request.nonce, issuedAt: request.issuedAt + 1
  };
  return { certificate, signature: signPayload(identity.privateKey, certificate) };
}

test("creates an encrypted machine link request and emits browser-verifiable identity proofs", async () => {
  await withVault(async (vault, filePath) => {
    const request = await createGatewayMachineLinkRequest(vault, { now: 1_000_000 });
    assert.equal(request.protocol, "paillasse-machine-link");
    assert.equal(request.type, "request");
    assert.match(request.machineId, /^machine:[a-f0-9]{64}$/);
    const encrypted = await readFile(filePath, "utf8");
    assert.equal(encrypted.includes("BEGIN PRIVATE KEY"), false);
    assert.equal(encrypted.includes(request.nonce), false);

    const certificate = approve(request);
    const linked = await acceptGatewayMachineLinkCertificate(vault, certificate, { now: 1_000_001 });
    assert.equal(linked.machineId, request.machineId);
    assert.match(linked.ownerIdentityId, /^participant:[a-f0-9]{64}$/);

    const signer = await createGatewayMachineIdentitySigner(vault);
    const proof = await signer.createIdentityProof({
      nonce: "fresh-challenge-123456789",
      endpoint: "http://127.0.0.1:43821",
      gatewayId: "gateway:" + request.machineId + ":edge",
      machineId: request.machineId,
      ownerIdentityId: linked.ownerIdentityId
    });
    assert.equal(proof.machineId, request.machineId);
    assert.equal(await verifyMachineIdentityProof(proof), true);
  });
});

test("rejects a certificate for another machine, another request or a modified signature", async () => {
  await withVault(async vault => {
    const request = await createGatewayMachineLinkRequest(vault, { now: 2_000_000 });
    const approved = approve(request);
    const otherMachine = {
      ...approved,
      certificate: {
        ...approved.certificate,
        machineId: "machine:" + "f".repeat(64)
      }
    };
    await assert.rejects(acceptGatewayMachineLinkCertificate(vault, otherMachine, { now: 2_000_001 }),
      /Certificat de liaison/);
    const tampered = { ...approved, signature: approved.signature.slice(0, -1) + "A" };
    await assert.rejects(acceptGatewayMachineLinkCertificate(vault, tampered, { now: 2_000_001 }),
      /signature participante/);
    await assert.rejects(acceptGatewayMachineLinkCertificate(vault, approved, { now: request.expiresAt + 1 }),
      /signature participante|expiré/);
  });
});

test("refuses to overwrite an existing machine identity and cannot sign after vault lock", async () => {
  await withVault(async vault => {
    const request = await createGatewayMachineLinkRequest(vault, { now: 3_000_000 });
    await assert.rejects(createGatewayMachineLinkRequest(vault, { now: 3_000_001 }), /déjà une identité/);
    await acceptGatewayMachineLinkCertificate(vault, approve(request), { now: 3_000_001 });
    const signer = await createGatewayMachineIdentitySigner(vault);
    vault.lock();
    await assert.rejects(createGatewayMachineIdentitySigner(vault), /coffre pAIllasse déverrouillé/);
    await assert.rejects(signer.createIdentityProof({ purpose: "locked-vault" }), /verrouillé/);
  });
});
