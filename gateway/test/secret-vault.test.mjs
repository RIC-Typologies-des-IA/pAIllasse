import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEncryptedSecretVault } from "../src/secret-vault.mjs";

const PASSPHRASE = "a-long-test-passphrase-with-entropy";

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "paillasse-vault-"));
  const filePath = join(directory, "credentials.vault");
  const vault = createEncryptedSecretVault({ filePath, idleTimeoutMs: 0, ...options });
  t.after(async () => {
    vault.lock();
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, filePath, vault };
}

test("initializes an encrypted vault without writing provider credentials in plaintext", async t => {
  const { filePath, vault } = await fixture(t);
  await vault.initialize(PASSPHRASE);
  await vault.setSecret("provider:openai", "sk-provider-secret-value");
  const stored = await readFile(filePath, "utf8");
  assert.equal(stored.includes("sk-provider-secret-value"), false);
  assert.equal(vault.isUnlocked, true);
  assert.deepEqual(vault.listSecretMetadata().map(item => item.reference), ["provider:openai"]);
});

test("provider secrets are available only through the server-side callback and disappear on lock", async t => {
  const { vault } = await fixture(t);
  await vault.initialize(PASSPHRASE);
  await vault.setSecret("provider:anthropic", "anthropic-secret");
  const received = await vault.withSecret("provider:anthropic", secret => secret);
  assert.equal(received, "anthropic-secret");
  vault.lock();
  assert.equal(vault.isUnlocked, false);
  assert.throws(() => vault.listSecretMetadata(), /verrouillé/);
  await assert.rejects(vault.withSecret("provider:anthropic", () => {}), /verrouillé/);
  await vault.unlock(PASSPHRASE);
  assert.equal(await vault.withSecret("provider:anthropic", value => value), "anthropic-secret");
});

test("rejects incorrect passphrases and authenticated-encryption tampering", async t => {
  const { filePath, vault } = await fixture(t);
  await vault.initialize(PASSPHRASE);
  await vault.setSecret("provider:openai", "sensitive-value");
  vault.lock();
  await assert.rejects(vault.unlock("wrong-passphrase-that-is-long-enough"), /incorrecte ou coffre altéré/);
  const envelope = JSON.parse(await readFile(filePath, "utf8"));
  const bytes = Buffer.from(envelope.ciphertext, "base64");
  bytes[0] ^= 0x01;
  envelope.ciphertext = bytes.toString("base64");
  await writeFile(filePath, JSON.stringify(envelope));
  await assert.rejects(vault.unlock(PASSPHRASE), /incorrecte ou coffre altéré/);
});

test("rotating a credential reference replaces its value and removal is durable", async t => {
  const { filePath, vault } = await fixture(t);
  await vault.initialize(PASSPHRASE);
  await vault.setSecret("provider:openai", "old-key");
  await vault.setSecret("provider:openai", "new-key");
  assert.equal(await vault.withSecret("provider:openai", value => value), "new-key");
  assert.equal(await vault.removeSecret("provider:openai"), true);
  assert.equal(await vault.removeSecret("provider:openai"), false);
  vault.lock();
  await vault.unlock(PASSPHRASE);
  assert.deepEqual(vault.listSecretMetadata(), []);
  assert.equal((await stat(filePath)).isFile(), true);
});

test("uses restrictive file permissions where supported and rejects invalid secret references", async t => {
  const { filePath, vault } = await fixture(t);
  await vault.initialize(PASSPHRASE);
  await assert.rejects(vault.setSecret("../outside", "secret"), /Référence/);
  await assert.rejects(vault.setSecret("provider:openai", ""), /non vide/);
  if (process.platform !== "win32") {
    const mode = (await stat(filePath)).mode & 0o777;
    assert.equal(mode, 0o600);
  }
});

test("automatically locks the vault after the configured idle interval", async t => {
  const { vault } = await fixture(t, { idleTimeoutMs: 25 });
  await vault.initialize(PASSPHRASE);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(vault.isUnlocked, false);
});
