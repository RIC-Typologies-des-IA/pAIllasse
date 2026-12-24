import test from "node:test";
import assert from "node:assert/strict";
import {
  isSafeProductResourcePath,
  loadProductConfig,
  validateProductConfig
} from "../src/product-config.js";

const minimalProduct = () => ({
  schemaVersion: 1,
  product: {
    id: "sample-lab",
    name: "Sample Lab",
    shortName: "Sample",
    description: "A generic experimental product."
  },
  presentation: { workspaceTitle: "Workspace" },
  capabilities: { experiments: true, scoring: true },
  inference: {
    tasks: [
      { id: "chat", kind: "llm" },
      { id: "evaluation", kind: "scoring" }
    ]
  },
  scoringProfiles: [{
    id: "quality",
    taskId: "evaluation",
    dimensions: [{
      id: "clarity",
      label: "Clarity",
      instructions: "Evaluate clarity.",
      min: 0,
      max: 1
    }]
  }],
  workflows: [{ id: "default", resource: "resources/workflow.json" }],
  resources: { workflow: "resources/workflow.json" },
  storage: { productId: "sample-lab" },
  compatibility: { runtime: ">=0.1.0 <1.0.0" }
});

test("accepts a product config without ICARE-specific vocabulary", () => {
  const result = validateProductConfig(minimalProduct());
  assert.deepEqual(result, { valid: true, errors: [] });
});

test("rejects unknown capabilities rather than silently ignoring them", () => {
  const config = minimalProduct();
  config.capabilities.maieutique = true;
  const result = validateProductConfig(config);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("Capacité inconnue : maieutique")));
});

test("rejects duplicate inference task identifiers", () => {
  const config = minimalProduct();
  config.inference.tasks.push({ id: "chat", kind: "llm" });
  const result = validateProductConfig(config);
  assert.ok(result.errors.some(error => error.includes("identifiants de tâches")));
});

test("requires scoring profiles to reference an existing scoring task", () => {
  const config = minimalProduct();
  config.scoringProfiles[0].taskId = "missing";
  const result = validateProductConfig(config);
  assert.ok(result.errors.some(error => error.includes("tâche de scoring existante")));
});

test("rejects unsafe resource paths", () => {
  for (const path of ["../secret.txt", "/etc/passwd", "https://example.test/x", "resources/%2e%2e/secret"]) {
    assert.equal(isSafeProductResourcePath(path), false, path);
  }
  assert.equal(isSafeProductResourcePath("resources/workflow.json"), true);
});

test("loads and validates the product config before returning it", async () => {
  const config = minimalProduct();
  const loaded = await loadProductConfig({
    url: "/product.json",
    fetchImpl: async (url, options) => {
      assert.equal(url, "/product.json");
      assert.equal(options.cache, "no-cache");
      return { ok: true, json: async () => config };
    }
  });
  assert.equal(loaded.product.id, "sample-lab");
});

test("does not return an invalid fetched product config", async () => {
  await assert.rejects(
    loadProductConfig({
      fetchImpl: async () => ({ ok: true, json: async () => ({ schemaVersion: 999 }) })
    }),
    /Configuration produit invalide/
  );
});
