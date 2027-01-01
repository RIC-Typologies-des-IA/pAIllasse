import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import {
  createOkfBundle, parseOkfFrontmatter, scanOkfVault, planOkfVaultSync,
  applyOkfVaultSyncPlan, normalizeVaultPath, writeOkfBundle, syncOkfProject, sha256Text,
  createProjectOkfBundle, importOkfConcepts, resolveOkfSyncConflict, createOkfSyncStateStore,
  bindOkfConceptIdentity
} from "../src/knowledge/okf-vault.js";

function memoryVault(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    async listFiles() { return [...files.keys()].sort(); },
    async readFile(path) {
      if (!files.has(path)) { const error = new Error("missing"); error.name = "NotFoundError"; throw error; }
      return files.get(path);
    },
    async writeFile(path, content, { expectedDigest } = {}) {
      const current = files.get(path) ?? null;
      if (expectedDigest !== undefined) {
        const actual = current === null ? null : await (await import("../src/knowledge/okf-vault.js")).sha256Text(current);
        if (actual !== expectedDigest) throw new Error("Le fichier du coffre a changé");
      }
      files.set(path, content);
      const { sha256Text } = await import("../src/knowledge/okf-vault.js");
      return { path, digest: await sha256Text(content) };
    }
  };
}

test("creates an OKF 0.3 bundle with root index, plain log and concepts", () => {
  const files = createOkfBundle({
    title: "Projet test", description: "Connaissances du projet.",
    generatedAt: "2027-01-01T10:00:00Z",
    concepts: [{
      path: "documents/protocole.md", type: "Project Document", title: "Protocole",
      projectId: "project:one", resourceId: "document:one", revisionId: "revision:one",
      body: "# Protocole\n\nTexte."
    }]
  });
  assert.match(files.get("index.md"), /^---\nokf_version: "0.3"/);
  assert.doesNotMatch(files.get("log.md"), /^---/);
  assert.match(files.get("documents/protocole.md"), /type: "Project Document"/);
  assert.match(files.get("documents/protocole.md"), /resource_id: "document:one"/);
});

test("parses identity fields while preserving unknown OKF metadata and body", () => {
  const source = [
    "---", "type: Metric", "title: 'Une note'", "custom_field: keep-me",
    "x-paillasse:", "  project_id: project:one", "  resource_id: document:one",
    "---", "", "# Body", ""
  ].join("\n");
  const parsed = parseOkfFrontmatter(source);
  assert.equal(parsed.metadata.type, "Metric");
  assert.equal(parsed.metadata["x-paillasse"].resource_id, "document:one");
  assert.match(parsed.body, /# Body/);
  assert.equal(parsed.metadata.custom_field, "keep-me");
});

test("scans only OKF concepts and ignores hidden and reserved files", async () => {
  const vault = memoryVault({
    "index.md": '---\nokf_version: "0.3"\ntitle: "Vault"\n---\n\n# Vault\n',
    "log.md": "# History\n",
    "README.md": "# Not a concept\n",
    "notes/a.md": '---\ntype: Note\ntitle: A\n---\n\nBody\n',
    ".obsidian/app.json": "{}",
    "notes/index.md": "# Notes\n"
  });
  const result = await scanOkfVault(vault);
  assert.equal(result.okfVersion, "0.3");
  assert.deepEqual(result.concepts.map(item => item.path), ["notes/a.md"]);
});

test("rejects paths that escape or address hidden vault files", () => {
  assert.throws(() => normalizeVaultPath("../outside.md"));
  assert.throws(() => normalizeVaultPath(".obsidian/app.json"));
  assert.throws(() => normalizeVaultPath("notes/../../outside.md"));
});

test("plans local-only and remote-only edits without treating absence as deletion", async () => {
  const local = { path: "notes/a.md", resourceId: "document:a", content: "local" };
  const remote = { path: "notes/b.md", resourceId: "document:b", content: "remote", revisionId: "r1" };
  const plan = await planOkfVaultSync({ localConcepts: [local], remoteResources: [remote] });
  assert.deepEqual(plan.actions.map(action => action.kind), ["link-required", "pull-new"]);
  assert.ok(!plan.actions.some(action => action.kind.includes("delete")));
});

test("detects concurrent edits instead of silently overwriting either side", async () => {
  const local = { path: "notes/a.md", resourceId: "document:a", content: "local changed" };
  const remote = { path: "notes/a.md", resourceId: "document:a", content: "remote changed", revisionId: "r2" };
  const baseline = [{
    resourceId: "document:a", path: "notes/a.md",
    localDigest: "0".repeat(64), remoteDigest: "0".repeat(64), remoteRevision: "r1"
  }];
  const plan = await planOkfVaultSync({ localConcepts: [local], remoteResources: [remote], baseline });
  assert.equal(plan.actions[0].kind, "conflict");
});

test("pushes a local edit with compare-and-swap and advances its baseline", async () => {
  const { sha256Text } = await import("../src/knowledge/okf-vault.js");
  const oldDigest = await sha256Text("old");
  const local = { path: "notes/a.md", resourceId: "document:a", content: "new" };
  const remote = { path: "notes/a.md", resourceId: "document:a", content: "old", revisionId: "r1" };
  const baseline = [{ resourceId: "document:a", path: "notes/a.md", localDigest: oldDigest, remoteDigest: oldDigest, remoteRevision: "r1" }];
  const plan = await planOkfVaultSync({ localConcepts: [local], remoteResources: [remote], baseline });
  const calls = [];
  const result = await applyOkfVaultSyncPlan({
    plan, vault: memoryVault(),
    project: { async writeResource(input) { calls.push(input); return { revisionId: "r2", digest: await sha256Text(input.content) }; } },
    baseline
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].expectedRevision, "r1");
  assert.equal(result.nextBaseline[0].remoteRevision, "r2");
});

test("pulls a remote edit with local compare-and-swap", async () => {
  const { sha256Text } = await import("../src/knowledge/okf-vault.js");
  const oldDigest = await sha256Text("old");
  const vault = memoryVault({ "notes/a.md": "old" });
  const local = { path: "notes/a.md", resourceId: "document:a", content: "old" };
  const remote = { path: "notes/a.md", resourceId: "document:a", content: "new", revisionId: "r2" };
  const baseline = [{ resourceId: "document:a", path: "notes/a.md", localDigest: oldDigest, remoteDigest: oldDigest, remoteRevision: "r1" }];
  const plan = await planOkfVaultSync({ localConcepts: [local], remoteResources: [remote], baseline });
  const result = await applyOkfVaultSyncPlan({ plan, vault, project: {}, baseline });
  assert.equal(vault.files.get("notes/a.md"), "new");
  assert.equal(result.nextBaseline[0].remoteRevision, "r2");
});

test("leaves conflicts and missing files pending without deleting remote history", async () => {
  const plan = await planOkfVaultSync({
    localConcepts: [],
    remoteResources: [{ path: "notes/a.md", resourceId: "document:a", content: "remote", revisionId: "r2" }],
    baseline: [{ resourceId: "document:a", path: "notes/a.md", localDigest: "0".repeat(64), remoteDigest: "0".repeat(64), remoteRevision: "r1" }]
  });
  const result = await applyOkfVaultSyncPlan({ plan, vault: memoryVault(), project: {}, baseline: [] });
  assert.equal(result.pending[0].kind, "local-missing");
});


test("writes a bundle into a subdirectory without touching existing Obsidian configuration", async () => {
  const vault = memoryVault({ ".obsidian/app.json": "{\"theme\":\"dark\"}" });
  const bundle = createOkfBundle({
    title: "Vault", description: "Test bundle.",
    concepts: [{ path: "notes/a.md", type: "Note", title: "A", body: "Body." }]
  });
  await writeOkfBundle(vault, bundle, { prefix: "paillasse-project" });
  assert.equal(vault.files.get(".obsidian/app.json"), "{\"theme\":\"dark\"}");
  assert.ok(vault.files.has("paillasse-project/index.md"));
  assert.ok(vault.files.has("paillasse-project/notes/a.md"));
  await assert.rejects(writeOkfBundle(vault, bundle, { prefix: "paillasse-project" }), /existe déjà/);
});

test("sync orchestrator pushes a local edit and persists the next generation", async () => {
  const { createOkfBundle } = await import("../src/knowledge/okf-vault.js");
  const original = '---\ntype: Project Document\ntitle: "Protocol"\nx-paillasse:\n  project_id: "project:one"\n  resource_id: "document:one"\n  revision_id: "r1"\n---\n\nOld\n';
  const updated = original.replace("Old", "New");
  const vault = memoryVault({
    "index.md": '---\nokf_version: "0.3"\ntitle: "Project"\n---\n\n# Project\n',
    "documents/protocol.md": updated
  });
  const oldDigest = await sha256Text(original);
  const state = {
    generation: 3,
    baseline: [{ resourceId: "document:one", path: "documents/protocol.md",
      localDigest: oldDigest, remoteDigest: oldDigest, remoteRevision: "r1" }]
  };
  let saved = null;
  const stateStore = {
    async load() { return state; },
    async save(projectId, baseline, options) {
      saved = { projectId, baseline, options };
      return { generation: options.expectedGeneration + 1, baseline };
    }
  };
  const writes = [];
  const result = await syncOkfProject({
    projectId: "project:one", vault, stateStore,
    project: {
      async listResources() {
        return [{ resourceId: "document:one", path: "documents/protocol.md", content: original, revisionId: "r1" }];
      },
      async writeResource(input) {
        writes.push(input);
        return { revisionId: "r2", digest: await sha256Text(input.content) };
      }
    }
  });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expectedRevision, "r1");
  assert.match(writes[0].requestId, /^okf-sync:document:one:/);
  assert.equal(saved.projectId, "project:one");
  assert.equal(saved.options.expectedGeneration, 3);
  assert.equal(result.state.generation, 4);
});

test("sync orchestrator keeps a missing local note pending and never deletes its remote resource", async () => {
  const vault = memoryVault({
    "index.md": '---\nokf_version: "0.3"\ntitle: "Project"\n---\n\n# Project\n'
  });
  const state = {
    generation: 1,
    baseline: [{ resourceId: "document:gone", path: "documents/gone.md",
      localDigest: "0".repeat(64), remoteDigest: "0".repeat(64), remoteRevision: "r1" }]
  };
  let writes = 0;
  let saves = 0;
  const result = await syncOkfProject({
    projectId: "project:one", vault,
    stateStore: { async load() { return state; }, async save() { saves++; } },
    project: { async listResources() {
      return [{ resourceId: "document:gone", path: "documents/gone.md", content: "still here", revisionId: "r2" }];
    }, async writeResource() { writes++; } }
  });
  assert.equal(result.plan.actions[0].kind, "local-missing");
  assert.equal(result.applied.pending.length, 1);
  assert.equal(writes, 0);
  assert.equal(saves, 0);
});


test("projects authorized resources into OKF and excludes private conversations by default", async () => {
  const result = await createProjectOkfBundle({
    project: { id: "project:one", title: "Project One" },
    resources: [
      { id: "doc:one", kind: "document", title: "Protocol", markdown: "# Protocol" },
      { id: "chat:private", kind: "conversation", scope: "personal", visibility: "private", title: "Private", markdown: "Private chat" },
      { id: "harness:one", kind: "harness", title: "Harness", summary: "Versioned harness",
        nativeContent: "{\"schemaVersion\":1}", nativeExtension: "json" }
    ]
  });
  assert.deepEqual(result.excludedResources, ["chat:private"]);
  assert.ok(result.files.has("documents/doc-one.md"));
  assert.ok(result.files.has("harnesses/harness-one.md"));
  assert.ok(result.files.has("data/harness/harness-one.json"));
  assert.doesNotMatch(result.files.get("index.md"), /Private/);
});

test("imports an OKF concept only after explicit approval and binds stable identity", async () => {
  const source = [
    '---', 'type: Reference', 'title: "External note"', 'custom_field: preserve',
    '---', '', '# External note', '', 'Text.'
  ].join("\n");
  const vault = memoryVault({
    "index.md": '---\nokf_version: "0.3"\ntitle: "External"\n---\n\n# External\n',
    "notes/external.md": source
  });
  const created = [];
  const result = await importOkfConcepts({
    projectId: "project:one",
    vault,
    authorizeImport: async concept => concept.metadata.type === "Reference",
    project: {
      async createResource(input) {
        created.push(input);
        return { resourceId: input.resourceId, revisionId: "r1" };
      }
    }
  });
  assert.equal(result.imported.length, 1);
  assert.equal(created.length, 1);
  const updated = vault.files.get("notes/external.md");
  assert.match(updated, /custom_field: preserve/);
  assert.match(updated, /resource_id: "okf:/);
  assert.match(updated, /project_id: "project:one"/);
});

test("does not import an unapproved OKF concept", async () => {
  const vault = memoryVault({
    "index.md": '---\nokf_version: "0.3"\ntitle: "External"\n---\n\n# External\n',
    "notes/external.md": '---\ntype: Reference\ntitle: External\n---\n\nText\n'
  });
  let calls = 0;
  const result = await importOkfConcepts({
    projectId: "project:one", vault,
    authorizeImport: async () => false,
    project: { async createResource() { calls++; } }
  });
  assert.equal(calls, 0);
  assert.equal(result.skipped[0].reason, "not-authorized");
});


test("resolves a conflict only through an explicit choice and compare-and-swap", async () => {
  const localContent = "local revision";
  const remoteContent = "remote revision";
  const action = {
    kind: "conflict", resourceId: "document:a", path: "notes/a.md",
    localDigest: await sha256Text(localContent), remoteDigest: await sha256Text(remoteContent),
    remoteRevision: "r2", expectedLocalDigest: await sha256Text(localContent),
    localContent, remoteContent
  };
  const writes = [];
  const keepLocal = await resolveOkfSyncConflict({
    action, choice: "local", vault: memoryVault(),
    project: { async writeResource(input) {
      writes.push(input);
      return { revisionId: "r3", digest: await sha256Text(input.content) };
    } }
  });
  assert.equal(keepLocal.choice, "local");
  assert.equal(writes[0].expectedRevision, "r2");
  const vault = memoryVault({ "notes/a.md": localContent });
  const keepRemote = await resolveOkfSyncConflict({ action, choice: "remote", vault, project: {} });
  assert.equal(keepRemote.choice, "remote");
  assert.equal(vault.files.get("notes/a.md"), remoteContent);
  await assert.rejects(resolveOkfSyncConflict({ action, choice: "overwrite", vault, project: {} }), /choix explicite/);
});


test("stores vault cursors in the existing settings store with generation compare-and-swap", async () => {
  const factory = new IDBFactory();
  const database = await new Promise((resolve, reject) => {
    const request = factory.open("okf-sync-test", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings", { keyPath: ["productId", "key"] });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const store = createOkfSyncStateStore(database, "paillasse");
  const initial = await store.load("project:one");
  assert.equal(initial.generation, 0);
  const saved = await store.save("project:one", [{
    resourceId: "document:one", path: "documents/one.md",
    localDigest: "a".repeat(64), remoteDigest: "a".repeat(64), remoteRevision: "r1"
  }], { expectedGeneration: 0 });
  assert.equal(saved.generation, 1);
  assert.equal((await store.load("project:one")).baseline.length, 1);
  await assert.rejects(store.save("project:one", [], { expectedGeneration: 0 }), /autre onglet/);
  database.close();
});


test("reads YAML 1.2 flow collections and rejects duplicate frontmatter keys", () => {
  const parsed = parseOkfFrontmatter([
    "---", "type: Reference", "title: Flow style",
    "tags: [research, \"portable format\"]",
    "x-paillasse: { project_id: \"project:one\", resource_id: \"document:one\" }",
    "---", "", "Body"
  ].join("\n"));
  assert.deepEqual(parsed.metadata.tags, ["research", "portable format"]);
  assert.equal(parsed.metadata["x-paillasse"].resource_id, "document:one");
  assert.throws(() => parseOkfFrontmatter([
    "---", "type: Reference", "type: Duplicate", "---", "", "Body"
  ].join("\n")), /duplicate|unique|already set/i);
});


test("adds stable pAIllasse identity to an existing flow-style extension without dropping keys", () => {
  const source = [
    "---", "type: Reference",
    'x-paillasse: { external_key: "keep", project_id: "project:one" }',
    "---", "", "Body"
  ].join("\n");
  const bound = bindOkfConceptIdentity(source, { projectId: "project:one", resourceId: "document:one" });
  const parsed = parseOkfFrontmatter(bound);
  assert.equal(parsed.metadata["x-paillasse"].external_key, "keep");
  assert.equal(parsed.metadata["x-paillasse"].project_id, "project:one");
  assert.equal(parsed.metadata["x-paillasse"].resource_id, "document:one");
});
