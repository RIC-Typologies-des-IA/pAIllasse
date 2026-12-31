import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEncryptedSecretVault } from "../src/secret-vault.mjs";
import { createCoturnRestCredentialIssuer } from "../src/coturn-rest-credentials.mjs";

test("mints identity-scoped, expiring coturn REST credentials from the encrypted vault", async () => {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-coturn-"));
  const vault = createEncryptedSecretVault({
    filePath: join(directory, "vault", "credentials.vault"), idleTimeoutMs: 0
  });
  await vault.initialize("a-very-long-test-passphrase");
  try {
    await vault.setSecret("turn:shared-secret", "coturn-shared-secret");
    const now = 1_800_000_000_000;
    const issue = createCoturnRestCredentialIssuer({
      vault, credentialRef: "turn:shared-secret",
      urls: ["turn:turn.example.test:3478?transport=udp", "turns:turn.example.test:5349?transport=tcp"],
      ttlSeconds: 300, now: () => now
    });
    const result = await issue({ principal: { identityId: "participant:abc123" } });
    const expiresAt = Math.floor(now / 1000) + 300;
    const username = expiresAt + ":participant:abc123";
    const expected = createHmac("sha1", "coturn-shared-secret").update(username).digest("base64");
    assert.equal(result.iceServers[0].username, username);
    assert.equal(result.iceServers[0].credential, expected);
    assert.deepEqual(result.iceServers[0].urls, [
      "turn:turn.example.test:3478?transport=udp",
      "turns:turn.example.test:5349?transport=tcp"
    ]);
    assert.equal(result.expiresAt, expiresAt * 1000);
    assert.equal(JSON.stringify(result).includes("coturn-shared-secret"), false);
    await assert.rejects(issue({ principal: { identityId: "participant:abc123" }, signal: AbortSignal.abort() }),
      /annulée/);
  } finally {
    vault.lock();
    await rm(directory, { recursive: true, force: true });
  }
});
