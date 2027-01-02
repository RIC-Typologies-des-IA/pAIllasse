import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createGatewayDocumentStorageAdapter } from "../src/documents/gateway-storage-adapter.js";

test("routes immutable document snapshots through the selected document-storage capability", async () => {
  const calls = [];
  const stored = new Map();
  const router = {
    async invoke(capabilityId, request) {
      calls.push({ capabilityId, request });
      const key = [request.input.projectId, request.input.resourceId,
        request.input.revisionId, request.input.digest].join("/");
      if (request.operation === "store-object") {
        stored.set(key, request.input.contentBase64);
        return { gatewayId: "gateway:machine:storage", machineId: "machine:" + "b".repeat(64), result: {
          digest: request.input.digest, immutable: true
        } };
      }
      return { gatewayId: "gateway:machine:storage", machineId: "machine:" + "b".repeat(64), result: {
        digest: request.input.digest, contentBase64: stored.get(key)
      } };
    }
  };
  const adapter = createGatewayDocumentStorageAdapter({ router });
  const bytes = new TextEncoder().encode("opaque Yjs snapshot");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const projectId = "project:" + "x".repeat(180);
  const reference = await adapter.putVersion({
    projectId, resourceId: "document:one",
    revisionId: "revision:one", content: bytes, requestId: "snapshot-write-001"
  });
  assert.equal(reference.digest, digest);
  assert.equal(reference.gatewayId, "gateway:machine:storage");
  assert.equal(reference.machineId, "machine:" + "b".repeat(64));
  const restored = await adapter.getVersion({
    projectId: "project:one", resourceId: "document:one",
    revisionId: "revision:one", digest, requestId: "snapshot-read-001",
    gatewayId: reference.gatewayId, machineId: reference.machineId
  });
  assert.deepEqual(restored, bytes);
  assert.deepEqual(calls.map(call => call.capabilityId), ["document-storage", "document-storage"]);
  assert.deepEqual(calls.map(call => call.request.operation), ["store-object", "read-object"]);
  assert.equal(calls[1].request.gatewayId, reference.gatewayId);
});

test("rejects a gateway snapshot whose content does not match the requested digest", async () => {
  const bytes = new TextEncoder().encode("tampered");
  const digest = createHash("sha256").update(new TextEncoder().encode("expected")).digest("hex");
  const adapter = createGatewayDocumentStorageAdapter({ router: {
    async invoke() {
      return { result: { digest, contentBase64: btoa(String.fromCharCode(...bytes)) } };
    }
  } });
  await assert.rejects(adapter.getVersion({
    projectId: "project:one", resourceId: "document:one",
    revisionId: "revision:one", digest, requestId: "snapshot-read-002"
  }), /ne correspond pas/);
});

test("validates resource identity and stable request identifiers before dispatch", async () => {
  let calls = 0;
  const adapter = createGatewayDocumentStorageAdapter({ router: {
    async invoke() { calls++; return { result: { immutable: true } }; }
  } });
  await assert.rejects(adapter.putVersion({
    projectId: "../outside", resourceId: "document:one",
    revisionId: "revision:one", content: new Uint8Array([1]),
    requestId: "snapshot-write-003"
  }), /projectId invalide/);
  assert.equal(calls, 0);
});
