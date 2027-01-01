export const OKF_VERSION = "0.3";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const encoder = new TextEncoder();

function requireText(value, label, max = 512) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

export function normalizeVaultPath(value) {
  if (typeof value !== "string" || !value || value.includes("\\") || value.startsWith("/") || value.includes("\0")) {
    throw new TypeError("Chemin de coffre invalide.");
  }
  const parts = value.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) {
    throw new Error("Les chemins du coffre ne peuvent sortir de la racine ni viser des éléments masqués.");
  }
  return parts.join("/");
}

function yamlScalar(value) {
  const text = value.trim();
  if (!text) return "";
  if (text.startsWith('"')) {
    try { return JSON.parse(text); } catch { throw new Error("Chaîne YAML doublement citée invalide."); }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  if (text === "null" || text === "~") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return Number(text);
  return text.replace(/\s+#.*$/, "").trim();
}

/**
 * Read the fields needed for identity and routing without reserializing YAML.
 * The original frontmatter remains byte-for-byte intact when a note is imported.
 * Full YAML 1.2 validation is delegated to the OKF validator at the bundle boundary.
 */
export function parseOkfFrontmatter(markdown) {
  if (typeof markdown !== "string") throw new TypeError("Le concept OKF doit être du texte UTF-8.");
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return null;
  const source = match[1].split(/\r?\n/);
  const metadata = {};
  let currentMap = null;
  for (const line of source) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const top = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/);
    if (top) {
      const key = top[1];
      if (Object.prototype.hasOwnProperty.call(metadata, key)) throw new Error("Clé YAML dupliquée : " + key);
      const raw = top[2] ?? "";
      if (!raw.trim()) {
        metadata[key] = {};
        currentMap = key;
      } else {
        metadata[key] = yamlScalar(raw);
        currentMap = null;
      }
      continue;
    }
    const nested = line.match(/^ {2}([A-Za-z0-9_-]+):\s*(.*)$/);
    if (nested && currentMap) {
      if (!isRecord(metadata[currentMap])) metadata[currentMap] = {};
      if (Object.prototype.hasOwnProperty.call(metadata[currentMap], nested[1])) {
        throw new Error("Clé YAML imbriquée dupliquée : " + currentMap + "." + nested[1]);
      }
      metadata[currentMap][nested[1]] = yamlScalar(nested[2]);
    }
  }
  return { metadata, body: markdown.slice(match[0].length), frontmatter: match[1] };
}

function quote(value) {
  return JSON.stringify(String(value));
}

function renderConcept({ type, title, description, resource, tags = [], projectId, resourceId, revisionId, generatedAt, body = "" } = {}) {
  const lines = [
    "---",
    "type: " + quote(requireText(type, "type", 120)),
    "title: " + quote(requireText(title, "title", 240))
  ];
  if (description) lines.push("description: " + quote(requireText(description, "description", 1000)));
  if (resource) lines.push("resource: " + quote(requireText(resource, "resource", 2048)));
  if (tags.length) lines.push("tags: [" + tags.map(quote).join(", ") + "]");
  lines.push("generated:");
  lines.push("  by: " + quote("paillasse/0.1"));
  lines.push("  at: " + quote(generatedAt || new Date().toISOString()));
  if (projectId || resourceId || revisionId) {
    lines.push("x-paillasse:");
    if (projectId) lines.push("  project_id: " + quote(projectId));
    if (resourceId) lines.push("  resource_id: " + quote(resourceId));
    if (revisionId) lines.push("  revision_id: " + quote(revisionId));
  }
  lines.push("---", "", String(body).replace(/\s+$/, ""), "");
  return lines.join("\n");
}

function renderRootIndex({ title, description, paths }) {
  const lines = [
    "---",
    "okf_version: " + quote(OKF_VERSION),
    "title: " + quote(title),
    "description: " + quote(description),
    "---",
    "",
    "# " + title,
    "",
    "This bundle contains the selected project knowledge and linked resources.",
    ""
  ];
  for (const path of paths) {
    const label = path.replace(/\.md$/, "").split("/").at(-1).replace(/[-_]/g, " ");
    lines.push("* [" + label + "](" + path + ")");
  }
  return lines.join("\n") + "\n";
}

/** Build an OKF v0.3 directory bundle. Concepts remain ordinary Markdown files. */
export function createOkfBundle({ title, description, concepts = [], generatedAt } = {}) {
  const bundleTitle = requireText(title, "title", 240);
  const bundleDescription = requireText(description, "description", 1000);
  if (!Array.isArray(concepts)) throw new TypeError("concepts doit être un tableau.");
  const files = new Map();
  const paths = [];
  for (const concept of concepts) {
    const path = normalizeVaultPath(concept.path);
    if (!path.endsWith(".md") || /(^|\/)(index|log)\.md$/i.test(path)) {
      throw new Error("Un concept doit être un fichier Markdown qui n'est pas réservé : " + path);
    }
    if (files.has(path)) throw new Error("Chemin de concept dupliqué : " + path);
    files.set(path, renderConcept({ ...concept, generatedAt }));
    paths.push(path);
  }
  paths.sort();
  files.set("index.md", renderRootIndex({ title: bundleTitle, description: bundleDescription, paths }));
  files.set("log.md", "# Bundle history\n\n## " + (generatedAt || new Date().toISOString()).slice(0, 10) +
    "\n\n* **Export**: Created an OKF v0.3 bundle from pAIllasse.\n");
  return files;
}

export async function sha256Text(value) {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 est requis.");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function createFileSystemVaultAdapter(directoryHandle) {
  if (!directoryHandle || directoryHandle.kind !== "directory" || typeof directoryHandle.getDirectoryHandle !== "function") {
    throw new TypeError("Un répertoire de coffre autorisé est requis.");
  }
  async function resolveDirectory(path, create = false) {
    let current = directoryHandle;
    const parts = path ? normalizeVaultPath(path).split("/") : [];
    for (const part of parts) current = await current.getDirectoryHandle(part, { create });
    return current;
  }
  async function resolveFile(path, create = false) {
    const normalized = normalizeVaultPath(path);
    const parts = normalized.split("/");
    const name = parts.pop();
    const directory = await resolveDirectory(parts.join("/"), create);
    return directory.getFileHandle(name, { create });
  }
  async function walk(directory, prefix = "") {
    const found = [];
    for await (const [name, handle] of directory.entries()) {
      if (name.startsWith(".")) continue;
      const path = prefix ? prefix + "/" + name : name;
      if (handle.kind === "directory") found.push(...await walk(handle, path));
      else if (handle.kind === "file") found.push(path);
    }
    return found;
  }
  return Object.freeze({
    async listFiles() { return (await walk(directoryHandle)).sort(); },
    async readFile(path) {
      const handle = await resolveFile(path);
      return (await handle.getFile()).text();
    },
    async writeFile(path, content, { expectedDigest } = {}) {
      const normalized = normalizeVaultPath(path);
      let current = null;
      try { current = await this.readFile(normalized); } catch (error) {
        if (error?.name !== "NotFoundError") throw error;
      }
      if (expectedDigest !== undefined) {
        const actual = current === null ? null : await sha256Text(current);
        if (actual !== expectedDigest) throw new Error("Le fichier du coffre a changé depuis la préparation de la synchronisation.");
      }
      const handle = await resolveFile(normalized, true);
      const writable = await handle.createWritable();
      try { await writable.write(String(content)); await writable.close(); }
      catch (error) { try { await writable.abort(); } catch {} throw error; }
      return { path: normalized, digest: await sha256Text(String(content)) };
    }
  });
}

/** Must be called directly from a user gesture. */
export async function pickOkfVault() {
  if (typeof globalThis.showDirectoryPicker !== "function") {
    throw new Error("L'accès aux répertoires n'est pas disponible dans ce navigateur.");
  }
  const handle = await globalThis.showDirectoryPicker({ mode: "readwrite" });
  return createFileSystemVaultAdapter(handle);
}

export async function writeOkfBundle(vault, files, { prefix = "", overwrite = false } = {}) {
  if (!vault || typeof vault.writeFile !== "function" || typeof vault.listFiles !== "function" || !(files instanceof Map)) {
    throw new TypeError("Un adaptateur de coffre et un bundle de fichiers sont requis.");
  }
  const normalizedPrefix = prefix ? normalizeVaultPath(prefix) + "/" : "";
  const existing = new Set(await vault.listFiles());
  const written = [];
  for (const [path, content] of files) {
    const target = normalizeVaultPath(normalizedPrefix + path);
    if (existing.has(target) && !overwrite) throw new Error("Le fichier existe déjà et ne sera pas écrasé : " + target);
    const expectedDigest = existing.has(target) ? await sha256Text(await vault.readFile(target)) : null;
    const result = await vault.writeFile(target, content, { expectedDigest });
    written.push(result);
  }
  return Object.freeze(written);
}

export async function scanOkfVault(vault) {
  if (!vault || typeof vault.listFiles !== "function" || typeof vault.readFile !== "function") {
    throw new TypeError("Un adaptateur de coffre est requis.");
  }
  const paths = (await vault.listFiles())
    .filter(path => typeof path === "string" && !path.split("/").some(part => part.startsWith(".")))
    .map(normalizeVaultPath);
  const root = paths.includes("index.md") ? parseOkfFrontmatter(await vault.readFile("index.md")) : null;
  const okfVersion = root?.metadata?.okf_version ?? null;
  const concepts = [];
  const warnings = [];
  for (const path of paths) {
    if (!path.endsWith(".md") || /(^|\/)(index|log)\.md$/i.test(path)) continue;
    const parsed = parseOkfFrontmatter(await vault.readFile(path));
    if (!parsed || typeof parsed.metadata.type !== "string" || !parsed.metadata.type.trim()) continue;
    concepts.push(Object.freeze({
      path, conceptId: path.slice(0, -3), metadata: parsed.metadata,
      body: parsed.body, content: await vault.readFile(path),
      resourceId: parsed.metadata["x-paillasse"]?.resource_id || null,
      projectId: parsed.metadata["x-paillasse"]?.project_id || null,
      revisionId: parsed.metadata["x-paillasse"]?.revision_id || null
    }));
  }
  if (!root) warnings.push("Le coffre ne contient pas d'index de bundle à la racine.");
  else if (okfVersion !== OKF_VERSION) warnings.push("Version OKF déclarée : " + String(okfVersion) + ". Lecture en mode best-effort.");
  return Object.freeze({ okfVersion, title: root?.metadata?.title || null, concepts, warnings });
}

function conceptResourceId(concept) {
  return concept.resourceId || (typeof concept.metadata?.resource === "string" &&
    concept.metadata.resource.startsWith("urn:paillasse:") ? concept.metadata.resource : null);
}

/**
 * Three-way sync planner. Missing files never become deletion commands.
 * Both sides changing from the same baseline creates a conflict.
 */
export async function planOkfVaultSync({ localConcepts = [], remoteResources = [], baseline = [] } = {}) {
  const baseById = new Map(baseline.map(item => [item.resourceId, item]));
  const localById = new Map();
  for (const concept of localConcepts) {
    const id = conceptResourceId(concept);
    if (id) localById.set(id, { ...concept, resourceId: id, digest: await sha256Text(concept.content) });
  }
  const remoteById = new Map();
  for (const resource of remoteResources) {
    const id = requireText(resource.resourceId, "remote.resourceId");
    if (typeof resource.content !== "string" || typeof resource.revisionId !== "string") {
      throw new TypeError("Une ressource distante doit fournir son contenu et sa révision.");
    }
    remoteById.set(id, { ...resource, resourceId: id, digest: await sha256Text(resource.content) });
  }
  const ids = new Set([...baseById.keys(), ...localById.keys(), ...remoteById.keys()]);
  const actions = [];
  for (const resourceId of [...ids].sort()) {
    const base = baseById.get(resourceId);
    const local = localById.get(resourceId);
    const remote = remoteById.get(resourceId);
    if (!base) {
      if (local && remote) {
        actions.push({ kind: local.digest === remote.digest ? "adopt" : "unlinked-conflict", resourceId, path: local.path,
          localDigest: local.digest, remoteDigest: remote.digest, remoteRevision: remote.revisionId });
      } else if (local) actions.push({ kind: "link-required", resourceId: null, path: local.path, localDigest: local.digest });
      else if (remote) actions.push({ kind: "pull-new", resourceId, path: remote.path, remoteDigest: remote.digest, remoteRevision: remote.revisionId, content: remote.content });
      continue;
    }
    if (!local && remote) {
      actions.push({ kind: "local-missing", resourceId, path: base.path, remoteRevision: remote.revisionId });
      continue;
    }
    if (local && !remote) {
      actions.push({ kind: "remote-missing", resourceId, path: local.path, localDigest: local.digest });
      continue;
    }
    if (!local && !remote) continue;
    const localChanged = local.digest !== base.localDigest;
    const remoteChanged = remote.digest !== base.remoteDigest || remote.revisionId !== base.remoteRevision;
    if (localChanged && remoteChanged) {
      actions.push({ kind: local.digest === remote.digest ? "converged" : "conflict", resourceId, path: local.path,
        localDigest: local.digest, remoteDigest: remote.digest, remoteRevision: remote.revisionId });
    } else if (localChanged) {
      actions.push({ kind: "push-local", resourceId, path: local.path, content: local.content,
        localDigest: local.digest, expectedRemoteRevision: base.remoteRevision });
    } else if (remoteChanged) {
      actions.push({ kind: "pull-remote", resourceId, path: remote.path || local.path, content: remote.content,
        remoteDigest: remote.digest, remoteRevision: remote.revisionId, expectedLocalDigest: local.digest });
    } else {
      actions.push({ kind: "unchanged", resourceId, path: local.path });
    }
  }
  return Object.freeze({ actions: Object.freeze(actions), createdAt: new Date().toISOString() });
}

/** Apply only non-conflicting changes. The caller persists the returned baseline atomically. */
export async function applyOkfVaultSyncPlan({ plan, vault, project, baseline = [] } = {}) {
  if (!plan || !Array.isArray(plan.actions) || !vault || !project) throw new TypeError("Plan, coffre et adaptateur projet requis.");
  const next = new Map(baseline.map(item => [item.resourceId, { ...item }]));
  const applied = [];
  const pending = [];
  for (const action of plan.actions) {
    if (action.kind === "push-local") {
      if (typeof project.writeResource !== "function") { pending.push(action); continue; }
      const result = await project.writeResource({
        resourceId: action.resourceId, content: action.content,
        expectedRevision: action.expectedRemoteRevision,
        requestId: "okf-sync:" + action.resourceId + ":" + action.localDigest
      });
      const remoteRevision = requireText(result?.revisionId, "revisionId");
      const remoteDigest = result.digest || action.localDigest;
      next.set(action.resourceId, {
        resourceId: action.resourceId, path: action.path, localDigest: action.localDigest,
        remoteDigest, remoteRevision
      });
      applied.push({ kind: action.kind, resourceId: action.resourceId, revisionId: remoteRevision });
    } else if (action.kind === "pull-remote" || action.kind === "pull-new") {
      const expectedDigest = action.kind === "pull-new" ? null : action.expectedLocalDigest;
      const result = await vault.writeFile(action.path, action.content, { expectedDigest });
      next.set(action.resourceId, {
        resourceId: action.resourceId, path: action.path, localDigest: result.digest,
        remoteDigest: action.remoteDigest, remoteRevision: action.remoteRevision
      });
      applied.push({ kind: action.kind, resourceId: action.resourceId, path: action.path });
    } else if (action.kind === "adopt" || action.kind === "converged" || action.kind === "unchanged") {
      // The baseline can advance only when both sides contain the same bytes.
      if (action.kind !== "unchanged") {
        const digest = action.localDigest || action.remoteDigest;
        next.set(action.resourceId, {
          ...(next.get(action.resourceId) || {}),
          resourceId: action.resourceId, path: action.path,
          localDigest: digest, remoteDigest: digest,
          remoteRevision: action.remoteRevision || next.get(action.resourceId)?.remoteRevision || null
        });
      }
      applied.push({ kind: action.kind, resourceId: action.resourceId || null });
    } else pending.push(action);
  }
  return Object.freeze({ applied, pending, nextBaseline: [...next.values()] });
}


/** Persist sync cursors in the existing settings store; no IndexedDB migration is needed. */
export function createOkfSyncStateStore(database, productId) {
  requireText(productId, "productId", 128);
  if (!database || typeof database.transaction !== "function") throw new TypeError("Une base IndexedDB pAIllasse est requise.");
  const keyFor = projectId => "okf-sync:" + requireText(projectId, "projectId", 256);
  return Object.freeze({
    async load(projectId) {
      const key = keyFor(projectId);
      const record = await new Promise((resolve, reject) => {
        const request = database.transaction("settings", "readonly").objectStore("settings").get([productId, key]);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Lecture du curseur OKF impossible."));
      });
      return record?.value || { generation: 0, baseline: [] };
    },
    async save(projectId, baseline, { expectedGeneration = 0 } = {}) {
      const key = keyFor(projectId);
      if (!Array.isArray(baseline) || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) {
        throw new TypeError("Nouveau curseur OKF ou génération attendue invalide.");
      }
      return new Promise((resolve, reject) => {
        const transaction = database.transaction("settings", "readwrite");
        const store = transaction.objectStore("settings");
        const request = store.get([productId, key]);
        let failure = null;
        request.onsuccess = () => {
          const current = request.result?.value || { generation: 0, baseline: [] };
          if (current.generation !== expectedGeneration) {
            failure = new Error("Le curseur OKF a été modifié dans un autre onglet.");
            transaction.abort();
            return;
          }
          store.put({
            productId, key, projectId,
            value: { generation: expectedGeneration + 1, baseline: structuredClone(baseline) },
            schemaVersion: 1, updatedAt: new Date().toISOString()
          });
        };
        request.onerror = () => {
          failure = request.error || new Error("Lecture du curseur OKF impossible.");
          transaction.abort();
        };
        transaction.oncomplete = () => resolve({ generation: expectedGeneration + 1, baseline });
        transaction.onabort = () => reject(failure || transaction.error || new Error("Écriture du curseur OKF interrompue."));
        transaction.onerror = () => { failure ||= transaction.error; };
      });
    }
  });
}

/** Run one authorized synchronization pass and persist its compare-and-swap baseline. */
export async function syncOkfProject({ projectId, vault, project, stateStore } = {}) {
  requireText(projectId, "projectId", 256);
  if (!project || typeof project.listResources !== "function") throw new TypeError("Un adaptateur projet autorisé est requis.");
  if (!stateStore || typeof stateStore.load !== "function" || typeof stateStore.save !== "function") {
    throw new TypeError("Un stockage de curseur de synchronisation est requis.");
  }
  const state = await stateStore.load(projectId);
  const scanned = await scanOkfVault(vault);
  const remoteResources = await project.listResources({ projectId });
  const plan = await planOkfVaultSync({
    localConcepts: scanned.concepts,
    remoteResources,
    baseline: state.baseline || []
  });
  const applied = await applyOkfVaultSyncPlan({
    plan, vault, project, baseline: state.baseline || []
  });
  const changed = applied.applied.some(item => ["push-local", "pull-local", "pull-new"].includes(item.kind));
  let savedState = state;
  if (changed) {
    savedState = await stateStore.save(projectId, applied.nextBaseline, {
      expectedGeneration: state.generation || 0
    });
  }
  return Object.freeze({
    scanned,
    plan,
    applied,
    state: savedState
  });
}
