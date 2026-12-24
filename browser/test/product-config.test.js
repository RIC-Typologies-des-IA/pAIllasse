import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  loadProductConfiguration,
  resolveProductResourceUrl,
  validateProductConfiguration
} from "../src/product-config.js";

const product = () => ({
  schemaVersion: 1,
  id: "org.ric.test-product",
  version: "1.2.3",
  identity: {
    title: "Produit de test",
    subtitle: "Sous-titre",
    description: "Description",
    locale: "fr-FR"
  },
  capabilities: {
    inference: ["llm", "scoring"],
    experiments: true,
    workflows: true,
    collaboration: true,
    annotations: true
  },
  scoring: {
    mode: "multilabel",
    criteria: [
      { id: "quality", label: "Qualité", instructions: "Évaluer la qualité." },
      { id: "coherence", label: "Cohérence", instructions: "Évaluer la cohérence." }
    ]
  }
});

function memoryCache() {
  const entries = new Map();
  return {
    async open() {
      return {
        async match(key) { return entries.get(key)?.clone() || undefined; },
        async put(key, value) { entries.set(key, value.clone()); }
      };
    }
  };
}

test("the shipped pAIllasse descriptor satisfies the runtime contract", async () => {
  const raw = await readFile(new URL("../product.json", import.meta.url), "utf8");
  const descriptor = validateProductConfiguration(JSON.parse(raw));
  assert.equal(descriptor.id, "org.ric.paillasse");
});

test("accepts generic scoring criteria without domain-specific assumptions", () => {
  const result = validateProductConfiguration(product());
  assert.deepEqual(result.scoring.criteria.map(item => item.id), ["quality", "coherence"]);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.scoring.criteria), true);
});

test("rejects unsupported schema versions and duplicate criterion identifiers", () => {
  assert.throws(() => validateProductConfiguration({ ...product(), schemaVersion: 2 }), /Version de schéma/);
  const invalid = product();
  invalid.scoring.criteria.push({ ...invalid.scoring.criteria[0] });
  assert.throws(() => validateProductConfiguration(invalid), /dupliqué/);
});

test("validates task-specific provider profiles without accepting embedded secrets", () => {
  const valid = product();
  valid.inference = {
    profiles: [{
      id: "local-llm",
      task: "llm",
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "model-a",
      credentialRef: "llm-key"
    }]
  };
  assert.equal(validateProductConfiguration(valid).inference.profiles[0].credentialRef, "llm-key");

  const secret = product();
  secret.inference = { profiles: [{ ...valid.inference.profiles[0], apiKey: "not-allowed" }] };
  assert.throws(() => validateProductConfiguration(secret), /propriété inconnue/);

  const remoteHttp = product();
  remoteHttp.inference = { profiles: [{ ...valid.inference.profiles[0], baseUrl: "http://api.example/v1" }] };
  assert.throws(() => validateProductConfiguration(remoteHttp), /Endpoint de profil non autorisé/);

  const querySecret = product();
  querySecret.inference = { profiles: [{ ...valid.inference.profiles[0], baseUrl: "https://api.example/v1?token=secret" }] };
  assert.throws(() => validateProductConfiguration(querySecret), /Endpoint de profil non autorisé/);
});

test("validates product-provided prompt presets and default selection", () => {
  const valid = product();
  valid.prompts = {
    defaultId: "system",
    items: [{ id: "system", name: "Prompt système", kind: "builtin", task: "llm", content: "Instructions." }]
  };
  assert.equal(validateProductConfiguration(valid).prompts.defaultId, "system");

  const missingContent = product();
  missingContent.prompts = { items: [{ id: "empty", name: "Vide", kind: "builtin" }] };
  assert.throws(() => validateProductConfiguration(missingContent), /content ou resourceUrl/);

  const invalidDefault = product();
  invalidDefault.prompts = { defaultId: "missing", items: [{ id: "system", name: "Prompt", kind: "builtin", content: "x" }] };
  assert.throws(() => validateProductConfiguration(invalidDefault), /defaultId/);
});

test("loads product prompt resources relative to the descriptor URL", async () => {
  const descriptor = product();
  descriptor.prompts = {
    defaultId: "system",
    items: [{ id: "system", name: "Prompt système", kind: "builtin", task: "llm", resourceUrl: "./prompts/system.md" }]
  };
  const calls = [];
  const loaded = await loadProductConfiguration("./product.json", {
    baseUrl: "https://app.example/products/lab/index.html",
    cacheStorage: null,
    fetchImpl: async url => {
      calls.push(url);
      if (url.endsWith("/product.json")) return new Response(JSON.stringify(descriptor), { status: 200 });
      if (url.endsWith("/prompts/system.md")) return new Response("Instructions du produit.", { status: 200 });
      return new Response("not found", { status: 404 });
    }
  });
  assert.equal(loaded.prompts.items[0].content, "Instructions du produit.");
  assert.deepEqual(calls, [
    "https://app.example/products/lab/product.json",
    "https://app.example/products/lab/prompts/system.md"
  ]);
});

test("rejects insecure remote product descriptor and prompt resource URLs", async () => {
  await assert.rejects(() => loadProductConfiguration("http://remote.example/product.json", {
    baseUrl: "https://app.example/index.html",
    cacheStorage: null,
    fetchImpl: async () => new Response("{}", { status: 200 })
  }), /URL de configuration produit non autorisée/);
  assert.throws(() => resolveProductResourceUrl("http://remote.example/prompt.md", "https://app.example/product.json"), /URL de ressource produit non autorisée/);
});

test("validates generic collaboration relays, TURN references and role policy", () => {
  const valid = product();
  valid.collaboration = {
    enabled: true,
    relays: ["wss://relay.example"],
    iceServers: [{ urls: ["turns:turn.example:5349"], username: "ric", credentialRef: "turn:primary" }],
    maxPeers: 12,
    audioEnabled: true,
    access: {
      approvalRequired: true,
      defaultRole: "member",
      roles: [
        { id: "owner", label: "Owner", permissions: ["read", "write", "invite", "approve", "manage"] },
        { id: "member", label: "Member", permissions: ["read", "write", "comment"] }
      ]
    }
  };
  assert.equal(validateProductConfiguration(valid).collaboration.maxPeers, 12);

  const noRelay = product();
  noRelay.collaboration = { enabled: true, access: { roles: [{ id: "member", label: "Member", permissions: ["read"] }] } };
  assert.throws(() => validateProductConfiguration(noRelay), /relais Nostr/);

  const insecureRelay = product();
  insecureRelay.collaboration = { relays: ["ws://relay.example"] };
  assert.throws(() => validateProductConfiguration(insecureRelay), /Relais Nostr non autorisé/);

  const rawSecret = product();
  rawSecret.collaboration = { iceServers: [{ urls: "turn:turn.example", credential: "do-not-store" }] };
  assert.throws(() => validateProductConfiguration(rawSecret), /Propriété inconnue/);

  const noDefault = product();
  noDefault.collaboration = { access: { approvalRequired: false, roles: [{ id: "member", label: "Member", permissions: ["read"] }] } };
  assert.throws(() => validateProductConfiguration(noDefault), /rôle par défaut/);
});

test("rejects unknown descriptor properties", () => {
  const invalid = product();
  invalid.identity.unapprovedScript = "window.alert(1)";
  assert.throws(() => validateProductConfiguration(invalid), /propriété inconnue/);
});

test("rejects unknown inference capabilities", () => {
  const invalid = product();
  invalid.capabilities.inference.push("icare-five-dimensions");
  assert.throws(() => validateProductConfiguration(invalid), /Capacité d'inférence inconnue/);
});

test("resolves relative resources and blocks unapproved origins", () => {
  assert.equal(
    resolveProductResourceUrl("./content/guide.md", "https://example.test/products/icare/product.json").href,
    "https://example.test/products/icare/content/guide.md"
  );
  assert.throws(
    () => resolveProductResourceUrl("https://other.test/guide.md", "https://example.test/product.json"),
    /Origine de ressource/
  );
  assert.equal(
    resolveProductResourceUrl("https://cdn.test/guide.md", "https://example.test/product.json", {
      allowedOrigins: ["https://cdn.test"]
    }).origin,
    "https://cdn.test"
  );
});

test("loads, validates and caches a product descriptor", async () => {
  const cacheStorage = memoryCache();
  const fetchImpl = async () => new Response(JSON.stringify(product()), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
  const result = await loadProductConfiguration("./product.json", {
    baseUrl: "https://example.test/pAIllasse/",
    fetchImpl,
    cacheStorage
  });
  assert.equal(result.id, "org.ric.test-product");
});

test("uses a validated cached descriptor when the network is unavailable", async () => {
  const cacheStorage = memoryCache();
  const url = "https://example.test/Assistant-ICARE/product.json";
  await loadProductConfiguration(url, {
    baseUrl: "https://example.test/pAIllasse/",
    fetchImpl: async () => new Response(JSON.stringify(product()), { status: 200 }),
    cacheStorage,
    allowedOrigins: ["https://example.test"]
  });
  const result = await loadProductConfiguration(url, {
    baseUrl: "https://example.test/pAIllasse/",
    fetchImpl: async () => { throw new TypeError("offline"); },
    cacheStorage,
    allowedOrigins: ["https://example.test"]
  });
  assert.equal(result.id, "org.ric.test-product");
});
