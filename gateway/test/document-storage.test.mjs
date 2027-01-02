import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDocumentStorageCapabilityHandler } from "../src/document-storage.mjs";

const principal = { identityId: "participant:alice" };
const bytes = Buffer.from("opaque encrypted document revision");
const digest = createHash("sha256").update(bytes).digest("hex");
const input = {
  projectId: "project:" + "x".repeat(180),
  resourceId: "document:protocol",
  revisionId: "revision:0001",
  digest,
  contentBase64: bytes.toString("base64")
};

test("stores immutable content-addressed objects and reads them with a separate authorization decision", async t => {
  const rootDirectory = await mkdtemp(join(tmpdir(), "paillasse-document-store-"));
  t.after(() => rm(rootDirectory, { recursive: true, force: true }));
  const decisions = [];
  const handler = createDocumentStorageCapabilityHandler({
    rootDirectory,
    authorize: async context => {
      decisions.push({ identityId: context.principal.identityId, operation: context.operation });
      return { allowed: true };
    }
  });
  const stored = await handler.invoke({ operation: "store-object", input, principal });
  assert.equal(stored.digest, digest);
  assert.equal(stored.immutable, true);
  const read = await handler.invoke({
    operation: "read-object",
    principal,
    input: {
      projectId: input.projectId,
      resourceId: input.resourceId,
      revisionId: input.revisionId,
      digest
    }
  });
  assert.equal(Buffer.from(read.contentBase64, "base64").toString(), bytes.toString());
  assert.deepEqual(decisions.map(item => item.operation), ["store-object", "read-object"]);
  const entries = await readFile(join(rootDirectory,
    createHash("sha256").update(input.projectId).digest("hex"),
    createHash("sha256").update(input.resourceId).digest("hex"),
    createHash("sha256").update(input.revisionId).digest("hex"),
    digest.slice(0, 2), digest.slice(2)));
  assert.deepEqual(entries, bytes);
  await assert.rejects(handler.invoke({
    operation: "read-object", principal,
    input: {
      projectId: input.projectId, resourceId: "document:other",
      revisionId: input.revisionId, digest
    }
  }), { code: "ENOENT" });
});

test("rejects unauthorized access, path traversal, and a mismatched content digest", async t => {
  const rootDirectory = await mkdtemp(join(tmpdir(), "paillasse-document-deny-"));
  t.after(() => rm(rootDirectory, { recursive: true, force: true }));
  const denied = createDocumentStorageCapabilityHandler({
    rootDirectory, authorize: async () => ({ allowed: false })
  });
  await assert.rejects(denied.invoke({ operation: "store-object", input, principal }), {
    code: "STORAGE_ACCESS_DENIED"
  });
  const allowed = createDocumentStorageCapabilityHandler({
    rootDirectory, authorize: async () => true
  });
  await assert.rejects(allowed.invoke({
    operation: "store-object",
    principal,
    input: { ...input, projectId: "../outside" }
  }), /projectId invalide/);
  await assert.rejects(allowed.invoke({
    operation: "store-object",
    principal,
    input: { ...input, digest: "0".repeat(64) }
  }), /digest annoncé/);
});

test("does not overwrite an existing content address", async t => {
  const rootDirectory = await mkdtemp(join(tmpdir(), "paillasse-document-immutable-"));
  t.after(() => rm(rootDirectory, { recursive: true, force: true }));
  const handler = createDocumentStorageCapabilityHandler({
    rootDirectory, authorize: async () => true
  });
  await handler.invoke({ operation: "store-object", input, principal });
  await handler.invoke({ operation: "store-object", input, principal });
  const stored = await readFile(join(rootDirectory,
    createHash("sha256").update(input.projectId).digest("hex"),
    createHash("sha256").update(input.resourceId).digest("hex"),
    createHash("sha256").update(input.revisionId).digest("hex"),
    digest.slice(0, 2), digest.slice(2)));
  assert.deepEqual(stored, bytes);
});
