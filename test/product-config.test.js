import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  isSafeProductResourcePath, isValidRuntimeRange, isRuntimeCompatible,
  loadProductConfig, loadProductDocuments, validateProductConfig
} from "../src/product-config.js";

const minimalProduct = () => ({
  schemaVersion: 1,
  product: { id: "sample-lab", name: "Sample Lab", shortName: "Sample", description: "A generic experimental product." },
  presentation: { workspaceTitle: "Workspace" },
  capabilities: { experiments: true, scoring: true },
  inference: { tasks: [{ id: "chat", kind: "llm" }, { id: "evaluation", kind: "scoring" }] },
  scoringProfiles: [{
    id: "quality",
    taskId: "evaluation",
    dimensions: [{ id: "clarity", label: "Clarity", instructions: "Evaluate clarity.", min: 0, max: 1 }]
  }],
  workflows: [{ id: "default", resource: "resources/workflow.json" }],
  resources: { workflow: "resources/workflow.json" },
  storage: { productId: "sample-lab" },
  compatibility: { runtime: ">=0.1.0 <1.0.0" }
});

test("accepts a product config without ICARE-specific vocabulary", () => {
  assert.deepEqual(validateProductConfig(minimalProduct()), { valid: true, errors: [] });
});

test("publishes a parseable JSON Schema for product manifests", async () => {
  const schema = JSON.parse(await readFile(new URL("../schemas/product.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.ok(schema.required.includes("schemaVersion"));
  assert.ok(schema.properties.scoringProfiles);
  assert.ok(schema.properties.collaboration);
  assert.ok(schema.properties.conversationPolicy);
  assert.ok(schema.properties.capabilities.properties.chat);
  assert.ok(schema.properties.presentation.properties.theme);
  assert.ok(schema.properties.presentation.properties.navigation);
});

test("validates the actual pAIllasse default product descriptor", async () => {
  const config = JSON.parse(await readFile(new URL("../public/product.json", import.meta.url), "utf8"));
  assert.deepEqual(validateProductConfig(config), { valid: true, errors: [] });
});


const collaborationPolicy = () => ({
  roles: [
    { id: "owner", label: "Owner", permissions: ["read", "write", "manage_members"] },
    { id: "editor", label: "Editor", permissions: ["read", "write"] },
    { id: "viewer", label: "Viewer", permissions: ["read"] }
  ],
  defaultRole: "viewer",
  requireOwnerApproval: true,
  invitationLifetimeSeconds: 86400
});

test("validates product-configured collaboration roles and owner approval", () => {
  const config = minimalProduct();
  config.capabilities.collaboration = true;
  config.collaboration = collaborationPolicy();
  assert.deepEqual(validateProductConfig(config), { valid: true, errors: [] });

  config.collaboration.defaultRole = "owner";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("defaultRole")));
  config.collaboration = collaborationPolicy();
  config.collaboration.roles[1].permissions.push("read");
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("permissions uniques")));
  config.collaboration = collaborationPolicy();
  config.collaboration.requireOwnerApproval = false;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("requireOwnerApproval")));
});

test("requires a policy when enabled and permits a dormant policy when disabled", () => {
  const config = minimalProduct();
  config.capabilities.collaboration = true;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("collaboration doit définir")));
  config.capabilities.collaboration = false;
  config.collaboration = collaborationPolicy();
  assert.deepEqual(validateProductConfig(config), { valid: true, errors: [] });
  config.collaboration.roles[0].permissions = [];
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("permissions uniques")));
});

test("validates product-specific navigation, principles and bounded theme tokens", () => {
  const config = minimalProduct();
  config.presentation = {
    workspaceTitle: "Dialogue ICARE",
    laboratoryTitle: "Référentiel ICARE",
    navigation: { home: "Dialogue", prompts: "Prompts système", inference: "Moteurs", documents: "Référentiel" },
    principles: [
      { title: "Explorer", description: "Faire émerger les représentations." },
      { title: "Structurer", description: "Organiser les éléments du système." }
    ],
    theme: { ink: "#172b4d", background: "#f3f5f8", accentStrong: "#173c64" }
  };
  assert.deepEqual(validateProductConfig(config), { valid: true, errors: [] });

  config.presentation.theme.ink = "navy";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("#RRGGBB")));
  config.presentation.theme.ink = "#172b4d";
  config.presentation.navigation.unknown = "Non autorisé";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("navigation inconnu")));
  delete config.presentation.navigation.unknown;
  config.presentation.principles = [{ title: "", description: "Texte" }];
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("titre et une description")));
});

test("validates and enforces the declared runtime version range", () => {
  assert.equal(isValidRuntimeRange(">=0.1.0 <1.0.0"), true);
  assert.equal(isValidRuntimeRange("latest"), false);
  assert.equal(isRuntimeCompatible(">=0.1.0 <1.0.0", "0.1.0"), true);
  assert.equal(isRuntimeCompatible(">=0.1.0 <1.0.0", "0.9.9"), true);
  assert.equal(isRuntimeCompatible(">=0.1.0 <1.0.0", "1.0.0"), false);
  assert.equal(validateProductConfig(minimalProduct(), { runtimeVersion: "1.0.0" }).valid, false);
});

test("requires explicit capabilities for scoring and transcription tasks", () => {
  const config = minimalProduct();
  config.capabilities.scoring = false;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("exige la capacité scoring")));
  config.inference.tasks = [{ id: "speech", kind: "transcription" }];
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("exige la capacité transcription")));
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
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("identifiants de tâches")));
});

test("requires scoring profiles to reference an existing scoring task", () => {
  const config = minimalProduct();
  config.scoringProfiles[0].taskId = "missing";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("tâche de scoring existante")));
});

test("validates product prompts and their declared resource paths", () => {
  const config = minimalProduct();
  config.capabilities.promptLibrary = true;
  config.resources.systemPrompt = "resources/system.md";
  config.prompts = [{ id: "system", name: "System prompt", kind: "system", resource: "resources/system.md" }];
  assert.equal(validateProductConfig(config).valid, true);
  config.prompts[0].resource = "resources/missing.md";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("ressource non déclarée")));
  config.prompts[0].resource = "resources/system.md";
  config.capabilities.promptLibrary = false;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("capacité promptLibrary")));
});

test("validates product document catalogs and their resource declarations", () => {
  const config = minimalProduct();
  config.capabilities.documents = true;
  config.documents = [{
    id: "workflow-doc", title: "Workflow", resource: "resources/workflow.json",
    format: "json", category: "Orchestration", editable: true
  }];
  assert.equal(validateProductConfig(config).valid, true);
  config.documents[0].resource = "resources/missing.json";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("ressource non déclarée")));
  config.documents[0].resource = "resources/workflow.json";
  config.capabilities.documents = false;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("capacité documents")));
});

test("loads product documents and validates JSON resources", async () => {
  const config = minimalProduct();
  config.documents = [{ id: "workflow-doc", title: "Workflow", resource: "resources/workflow.json", format: "json" }];
  const loaded = await loadProductDocuments(config, {
    fetchImpl: async (url, options) => {
      assert.equal(url, "./resources/workflow.json");
      assert.equal(options.cache, "no-cache");
      return { ok: true, text: async () => '{"schemaVersion":1,"steps":[]}' };
    }
  });
  assert.equal(loaded[0].format, "json");
  assert.match(loaded[0].content, /schemaVersion/);
  await assert.rejects(() => loadProductDocuments(config, {
    fetchImpl: async () => ({ ok: true, text: async () => "{broken" })
  }), /JSON .* invalide/);
});

test("validates scoring profile references from inference tasks", () => {
  const config = minimalProduct();
  config.inference.tasks[1].profile = "quality";
  assert.equal(validateProductConfig(config).valid, true);
  config.inference.tasks[1].profile = "missing";
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("profil de scoring absent")));
});

test("rejects unsafe resource paths, including encoded separators", () => {
  for (const path of ["../secret.txt", "/etc/passwd", "https://example.test/x", "assets/ric-logo.png", "resources/%2e%2e/secret", "resources/%2f..%2fsecret"]) {
    assert.equal(isSafeProductResourcePath(path), false, path);
  }
  assert.equal(isSafeProductResourcePath("resources/workflow.json"), true);
});

test("reports malformed inference.tasks without throwing", () => {
  const config = minimalProduct();
  config.inference.tasks = "not-an-array";
  const result = validateProductConfig(config);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("inference.tasks doit être un tableau")));
});

test("validates legacy storage source declarations", () => {
  const config = minimalProduct();
  config.storage.legacySources = [{ kind: "indexeddb", database: "legacy-db", schemaVersion: 1 }];
  assert.equal(validateProductConfig(config).valid, true);
  config.storage.legacySources[0].schemaVersion = 0;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("legacySources")));
});

test("loads and validates the product config before returning it", async () => {
  const config = minimalProduct();
  const loaded = await loadProductConfig({
    url: "/product.json",
    runtimeVersion: "0.1.0",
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
    loadProductConfig({ fetchImpl: async () => ({ ok: true, json: async () => ({ schemaVersion: 999 }) }) }),
    /Configuration produit invalide/
  );
});

test("validates a product-specific conversation policy without imposing a global visibility default", () => {
  const config = minimalProduct();
  config.capabilities.chat = true;
  config.conversationPolicy = {
    taskId: "chat",
    allowedScopes: ["personal"],
    allowedVisibilities: { personal: ["private"] }
  };
  assert.deepEqual(validateProductConfig(config), { valid: true, errors: [] });
  delete config.conversationPolicy;
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("conversationPolicy est requise")));
});

test("requires collaboration governance before enabling project conversations", () => {
  const config = minimalProduct();
  config.capabilities.chat = true;
  config.conversationPolicy = {
    taskId: "chat",
    allowedScopes: ["personal", "project"],
    allowedVisibilities: { personal: ["private"], project: ["private", "project"] }
  };
  assert.ok(validateProductConfig(config).errors.some(error => error.includes("portée project exige")));
  config.capabilities.collaboration = true;
  config.collaboration = collaborationPolicy();
  assert.deepEqual(validateProductConfig(config), { valid: true, errors: [] });
});

test("rejects project-wide visibility for personal conversations and invalid chat tasks", () => {
  const config = minimalProduct();
  config.capabilities.chat = true;
  config.conversationPolicy = {
    taskId: "evaluation",
    allowedScopes: ["personal"],
    allowedVisibilities: { personal: ["private", "project"] }
  };
  const errors = validateProductConfig(config).errors;
  assert.ok(errors.some(error => error.includes("tâche d'inférence de type llm")));
  assert.ok(errors.some(error => error.includes("Une conversation personal doit rester private")));
});
