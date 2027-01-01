import test from "node:test";
import assert from "node:assert/strict";
import {
  createOkfBundle, parseOkfFrontmatter, scanOkfVault, planOkfVaultSync,
  applyOkfVaultSyncPlan, normalizeVaultPath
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
