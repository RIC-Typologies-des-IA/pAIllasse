import test from "node:test";
import assert from "node:assert/strict";
import { buildDocumentStorageConfig } from "../src/document-storage-config.mjs";

test("builds an explicit project/resource/identity storage policy", async () => {
  const config = buildDocumentStorageConfig({
    directory: "./objects",
    grants: [{
      projectId: "project:one",
      resourceId: "main-document",
      identityId: "participant:alice",
      permissions: ["read", "write"]
    }]
  }, "/tmp/gateway-config");
  assert.equal(config.rootDirectory, "/tmp/gateway-config/objects");
  assert.equal(await config.authorize({
    principal: { identityId: "participant:alice" },
    projectId: "project:one", resourceId: "main-document", operation: "store-object"
  }), true);
  assert.equal(await config.authorize({
    principal: { identityId: "participant:bob" },
    projectId: "project:one", resourceId: "main-document", operation: "read-object"
  }), false);
  assert.equal(await config.authorize({
    principal: { identityId: "participant:alice" },
    projectId: "project:one", resourceId: "other-document", operation: "read-object"
  }), false);
});

test("rejects broad or malformed storage ACLs and keeps storage optional", () => {
  assert.equal(buildDocumentStorageConfig(null, "/tmp"), null);
  assert.throws(() => buildDocumentStorageConfig({ directory: "./objects", grants: [] }, "/tmp"), /grants/);
  assert.throws(() => buildDocumentStorageConfig({
    directory: "./objects",
    grants: [{ projectId: "*", resourceId: "*", identityId: "participant:alice", permissions: ["read"] }]
  }, "/tmp"), /Grant documentStorage invalide/);
});
