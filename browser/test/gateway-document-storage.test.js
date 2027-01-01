import test from "node:test";
import assert from "node:assert/strict";
import { createGatewayDocumentStorage } from "../src/gateways/document-storage.js";

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

test("writes and reads immutable document versions through the capability router", async () => {
  const content = new TextEncoder().encode("opaque document bytes");
  const expectedDigest = await sha256(content);
  const calls = [];
  const router = {
    async invoke(capabilityId, request) {
      calls.push({ capabilityId, request });
      if (request.operation === "store-object") {
        return { result: { digest: request.input.digest, immutable: true } };
      }
      return {
        result: {
          digest: request.input.digest,
          contentBase64: btoa(String.fromCharCode(...content))
        }
      };
    }
  };
  const storage = createGatewayDocumentStorage({ router });
  const reference = await storage.putVersion({
    projectId: "project:one", resourceId: "document:one", revisionId: "revision:one",
    content, requestId: "document-write-0001"
  });
  assert.equal(reference.digest, expectedDigest);
  assert.equal(reference.storage, "gateway");
  const restored = await storage.getVersion({
    projectId: "project:one", resourceId: "document:one", revisionId: "revision:one",
    digest: expectedDigest, requestId: "document-read-0001"
  });
  assert.deepEqual(restored, content);
  assert.deepEqual(calls.map(call => call.request.operation), ["store-object", "read-object"]);
  assert.ok(calls.every(call => call.capabilityId === "document-storage"));
});

test("rejects a gateway response whose bytes do not match the requested digest", async () => {
  const router = {
    async invoke() {
      return { result: { digest: "0".repeat(64), contentBase64: btoa("tampered") } };
    }
  };
  const storage = createGatewayDocumentStorage({ router });
  await assert.rejects(storage.getVersion({
    projectId: "project:one", resourceId: "document:one", revisionId: "revision:one",
    digest: "1".repeat(64), requestId: "document-read-0002"
  }), /digest/);
});
