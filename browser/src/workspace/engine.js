import { getSetting, putSetting } from "../storage/indexeddb.js";
import { describeTextAnchor } from "../documents/text-anchors.js";

const clone = value => structuredClone(value ?? null);
const createId = prefix => prefix + "-" + (globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2, 8));

export const detectCommentNature = text => {
  const value = String(text).toLocaleLowerCase();
  if (/bug|erreur|défaut|ne fonctionne|régression|contradiction/.test(value)) return "anomalie";
  if (/pourquoi|comment|question|incertain/.test(value)) return "question";
  if (/amélior|proposition|idée|suggère/.test(value)) return "amélioration";
  if (/test|essai|résultat|observ|trace/.test(value)) return "observation";
  return "remarque";
};

export function createWorkspaceState(value = {}) {
  const source = clone(value) || {};
  const profiles = Array.isArray(source.profiles) && source.profiles.length
    ? clone(source.profiles)
    : [{ id: "profile-default", name: "Personnalisation principale", documents: clone(source.documents || {}) }];
  const activeProfileId = profiles.some(profile => profile.id === source.activeProfileId) ? source.activeProfileId : profiles[0].id;
  const active = profiles.find(profile => profile.id === activeProfileId);
  const promptLibrary = Array.isArray(source.promptLibrary) ? clone(source.promptLibrary) : [];
  const requestedPromptId = active?.activePromptId ?? source.activePromptId;
  const activePromptId = promptLibrary.some(prompt => prompt.id === requestedPromptId) ? requestedPromptId : null;
  return {
    ...source,
    schemaVersion: 6,
    activeMode: source.activeMode === "laboratory" ? "laboratory" : "production",
    profiles,
    activeProfileId,
    documents: clone(active?.documents || source.documents || {}),
    promptLibrary,
    activePromptId,
    traceLinks: Array.isArray(source.traceLinks) ? clone(source.traceLinks) : [],
    tracePayloadContext: source.tracePayloadContext ? clone(source.tracePayloadContext) : null,
    communityProposals: Array.isArray(source.communityProposals) ? clone(source.communityProposals) : [],
    contributionSession: source.contributionSession ? clone(source.contributionSession) : null
  };
}

function syncProfile(state) {
  const profile = state.profiles.find(item => item.id === state.activeProfileId);
  if (profile) {
    profile.documents = clone(state.documents);
    profile.activePromptId = state.activePromptId || null;
  }
  return state;
}

export const documentContent = (state, id, base) =>
  state.activeMode === "laboratory" && typeof state.documents[id]?.draft === "string" ? state.documents[id].draft : base;

export function saveDraft(state, id, base, draft) {
  const next = clone(createWorkspaceState(state));
  const entry = next.documents[id] || { base, draft: base, history: [], comments: [] };
  entry.base ??= base;
  entry.draft = String(draft);
  entry.updatedAt = new Date().toISOString();
  next.documents[id] = entry;
  return syncProfile(next);
}

export function createPrompt(state, name, content, description = "") {
  const next = clone(createWorkspaceState(state));
  const label = String(name || "").trim();
  if (!label) throw new Error("Donnez un nom au prompt.");
  if (next.promptLibrary.some(prompt => prompt.name.toLocaleLowerCase() === label.toLocaleLowerCase())) throw new Error("Un prompt porte déjà ce nom.");
  const now = new Date().toISOString();
  const prompt = { id: createId("personal-prompt"), name: label, description: String(description || "").trim(), kind: "personal", content: String(content || ""), createdAt: now, updatedAt: now };
  next.promptLibrary.push(prompt);
  next.activePromptId = prompt.id;
  return syncProfile(next);
}

export function updatePromptContent(state, id, content) {
  const next = clone(createWorkspaceState(state));
  const prompt = next.promptLibrary.find(item => item.id === id);
  if (!prompt) throw new Error("Prompt introuvable.");
  if (prompt.kind !== "personal") throw new Error("Ce prompt fourni par le produit est en lecture seule.");
  prompt.content = String(content ?? "");
  prompt.updatedAt = new Date().toISOString();
  return syncProfile(next);
}

export function mergeProductPrompts(state, promptConfiguration) {
  const next = clone(createWorkspaceState(state));
  if (!promptConfiguration || !Array.isArray(promptConfiguration.items)) return next;
  const builtins = promptConfiguration.items.map(prompt => ({
    ...clone(prompt),
    kind: "builtin",
    content: String(prompt.content ?? ""),
    baseContent: String(prompt.content ?? "")
  }));
  const builtinIds = new Set(builtins.map(prompt => prompt.id));
  const personal = next.promptLibrary.filter(prompt => prompt.kind === "personal");
  if (personal.some(prompt => builtinIds.has(prompt.id))) throw new Error("Un prompt personnel utilise un identifiant réservé par le produit.");
  next.promptLibrary = [...builtins, ...personal];
  if (!next.promptLibrary.some(prompt => prompt.id === next.activePromptId)) {
    next.activePromptId = promptConfiguration.defaultId || builtins[0]?.id || null;
  }
  return syncProfile(next);
}

export function selectPrompt(state, id) {
  const next = clone(createWorkspaceState(state));
  if (!next.promptLibrary.some(prompt => prompt.id === id)) throw new Error("Prompt introuvable.");
  next.activePromptId = id;
  return syncProfile(next);
}

export function renamePrompt(state, id, name) {
  const next = clone(createWorkspaceState(state));
  const prompt = next.promptLibrary.find(item => item.id === id), label = String(name || "").trim();
  if (!prompt) throw new Error("Prompt introuvable.");
  if (prompt.kind !== "personal") throw new Error("Les prompts fournis par le produit ne peuvent pas être renommés.");
  if (!label) throw new Error("Donnez un nom au prompt.");
  if (next.promptLibrary.some(item => item.id !== id && item.name.toLocaleLowerCase() === label.toLocaleLowerCase())) throw new Error("Un prompt porte déjà ce nom.");
  prompt.name = label;
  prompt.updatedAt = new Date().toISOString();
  return next;
}

export function deletePrompt(state, id) {
  const next = clone(createWorkspaceState(state)), prompt = next.promptLibrary.find(item => item.id === id);
  if (!prompt) throw new Error("Prompt introuvable.");
  if (prompt.kind !== "personal") throw new Error("Les prompts fournis par le produit ne peuvent pas être supprimés.");
  next.promptLibrary = next.promptLibrary.filter(item => item.id !== id);
  if (next.activePromptId === id) { next.activePromptId = null; next.activeMode = "production"; }
  return syncProfile(next);
}

export function createProfile(state, name) {
  const next = clone(createWorkspaceState(state)), label = String(name || "").trim();
  if (!label) throw new Error("Donnez un nom au profil.");
  const profile = { id: createId("profile"), name: label, documents: clone(next.documents), activePromptId: next.activePromptId || null };
  next.profiles.push(profile);
  next.activeProfileId = profile.id;
  next.documents = clone(profile.documents);
  return next;
}

export function switchProfile(state, id) {
  const next = clone(createWorkspaceState(state)), profile = next.profiles.find(item => item.id === id);
  if (!profile) throw new Error("Profil de personnalisation introuvable.");
  syncProfile(next);
  next.activeProfileId = id;
  next.documents = clone(profile.documents || {});
  next.activePromptId = profile.activePromptId || null;
  return next;
}

export function compareProfiles(state, leftId, rightId) {
  const next = createWorkspaceState(state), left = next.profiles.find(profile => profile.id === leftId), right = next.profiles.find(profile => profile.id === rightId);
  if (!left || !right) throw new Error("Sélectionnez deux profils valides.");
  const ids = new Set([...Object.keys(left.documents || {}), ...Object.keys(right.documents || {})]);
  return [...ids].map(docId => ({
    docId, left: left.documents?.[docId] || null, right: right.documents?.[docId] || null,
    changed: JSON.stringify(left.documents?.[docId] || null) !== JSON.stringify(right.documents?.[docId] || null)
  })).filter(item => item.changed);
}

export function checkpointDraft(state, id, label = "Version expérimentale") {
  const next = clone(createWorkspaceState(state)), entry = next.documents[id];
  if (!entry) throw new Error("Aucun brouillon.");
  entry.history ||= [];
  entry.history.push({ label, content: entry.draft, createdAt: new Date().toISOString() });
  return syncProfile(next);
}

export function restoreProduction(state, id) {
  const next = clone(createWorkspaceState(state));
  if (next.documents[id]) next.documents[id].draft = next.documents[id].base;
  return syncProfile(next);
}

export function addComment(state, id, text, nature, anchor = null) {
  const next = clone(createWorkspaceState(state)), entry = next.documents[id];
  if (!entry) throw new Error("Document non chargé.");
  entry.comments ||= [];
  const comment = {
    id: createId("comment"), text: String(text).trim(), nature: nature || detectCommentNature(text),
    anchor: anchor && typeof anchor === "object" ? clone(anchor) : String(anchor || ""),
    createdAt: new Date().toISOString()
  };
  if (!comment.text) throw new Error("Commentaire vide.");
  entry.comments.push(comment);
  return { state: syncProfile(next), comment };
}

export function removeComment(state, id, commentId) {
  const next = clone(createWorkspaceState(state)), entry = next.documents[id];
  if (!entry) return next;
  entry.comments = (entry.comments || []).filter(comment => comment.id !== commentId);
  return syncProfile(next);
}

export function addTraceLink(state, link) {
  const next = clone(createWorkspaceState(state)), record = { ...clone(link), createdAt: new Date().toISOString() };
  next.traceLinks.push(record);
  return { state: next, link: record };
}

export function beginContributionSession(state, baselines = {}) {
  const next = clone(createWorkspaceState(state));
  next.contributionSession = {
    id: createId("contribution-session"), startedAt: new Date().toISOString(),
    profileId: next.activeProfileId,
    profileName: next.profiles.find(profile => profile.id === next.activeProfileId)?.name || "Personnalisation",
    activePromptId: next.activePromptId, baselines: clone(baselines),
    promptLibrary: clone(next.promptLibrary), traceLinks: clone(next.traceLinks),
    promptReferences: Object.fromEntries(next.promptLibrary.map(prompt => [prompt.id, String(prompt.baseContent ?? (prompt.kind === "personal" ? "" : prompt.content ?? ""))])),
    commentCounts: Object.fromEntries(Object.entries(next.documents).map(([id, entry]) => [id, entry.comments?.length || 0])),
    profileBaselines: Object.fromEntries(next.profiles.map(profile => [profile.id, clone(profile.documents || {})]))
  };
  return next;
}

export async function sha256Text(value) {
  const bytes = new TextEncoder().encode(String(value)), digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

const textTokens = value => String(value).match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];

export function buildTextOperations(base, draft, resourceKey = "resource", sessionId = "session") {
  const original = String(base), proposed = String(draft), a = textTokens(original), b = textTokens(proposed), n = a.length, m = b.length, edits = [];
  const pushEdit = (start, deleted, inserted) => { if (deleted || inserted) edits.push({ start, deleteText: deleted, insertText: inserted }); };
  if (n * m <= 4000000) {
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0, offset = 0, editStart = null, deleted = "", inserted = "";
    const flush = () => { if (editStart !== null) pushEdit(editStart, deleted, inserted); editStart = null; deleted = ""; inserted = ""; };
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { flush(); offset += a[i].length; i++; j++; continue; }
      if (editStart === null) editStart = offset;
      if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) inserted += b[j++];
      else if (i < n) { deleted += a[i]; offset += a[i].length; i++; }
    }
    flush();
  } else {
    let i = 0, j = 0;
    while (i < n && j < m && a[i] === b[j]) { i++; j++; }
    let ai = n - 1, bj = m - 1;
    while (ai >= i && bj >= j && a[ai] === b[bj]) { ai--; bj--; }
    pushEdit(a.slice(0, i).join("").length, a.slice(i, ai + 1).join(""), b.slice(j, bj + 1).join(""));
  }
  return edits.map((edit, index) => ({ id: sessionId + ":" + resourceKey + ":range:" + index, type: "replace-range", ...edit }));
}

export async function applyRgaOperations(base, expectedBaseHash, operations, resourceKey = "resource") {
  const original = String(base);
  if (await sha256Text(original) !== expectedBaseHash) throw new Error("Version de départ différente : opération CRDT refusée.");
  const list = operations || [];
  if (list.every(operation => operation.type === "replace-range")) {
    const ordered = [...list].sort((a, b) => b.start - a.start);
    let previousStart = original.length + 1, result = original;
    for (const operation of ordered) {
      const start = Number(operation.start), deleted = String(operation.deleteText || "");
      if (!Number.isInteger(start) || start < 0 || start + deleted.length > original.length || start + deleted.length > previousStart || result.slice(start, start + deleted.length) !== deleted) throw new Error("Opération de plage invalide, périmée ou chevauchante.");
      result = result.slice(0, start) + String(operation.insertText || "") + result.slice(start + deleted.length);
      previousStart = start;
    }
    return result;
  }
  const nodes = new Map(), root = "$root";
  let parent = root;
  for (let index = 0; index < original.length; index++) {
    const id = resourceKey + ":char:" + index;
    nodes.set(id, { id, parent, value: original[index], deleted: false, kind: "base" });
    parent = id;
  }
  for (const operation of list) {
    if (operation.type === "delete") {
      for (const id of operation.targets || []) { const node = nodes.get(id); if (node) node.deleted = true; }
    } else if (operation.type === "insert") {
      let after = operation.after || root;
      for (let index = 0; index < String(operation.text || "").length; index++) {
        const id = operation.id + ":char:" + index;
        nodes.set(id, { id, parent: after, value: operation.text[index], deleted: false, kind: "insert", operationId: operation.id });
        after = id;
      }
    }
  }
  const children = new Map();
  for (const node of nodes.values()) { if (!children.has(node.parent)) children.set(node.parent, []); children.get(node.parent).push(node); }
  const order = (left, right) => left.kind !== right.kind ? (left.kind === "insert" ? -1 : 1)
    : (left.kind === "insert" && right.kind === "insert" ? left.operationId.localeCompare(right.operationId) : left.id.localeCompare(right.id));
  for (const items of children.values()) items.sort(order);
  let output = "";
  const visit = id => { for (const node of children.get(id) || []) { if (!node.deleted) output += node.value; visit(node.id); } };
  visit(root);
  return output;
}

export async function buildContributionSessionProposal(state, catalog, { productName = "Application" } = {}) {
  const next = createWorkspaceState(state), session = next.contributionSession;
  if (!session) throw new Error("Aucune session contributive active.");
  const items = [];
  for (const profile of next.profiles) {
    const baselineProfile = session.profileBaselines?.[profile.id] || {}, profileName = profile.name || session.profileName;
    for (const document of catalog) {
      const baseline = session.baselines?.[document.id] || { content: "", referenceContent: "", comments: [] };
      const beforeEntry = baselineProfile[document.id] || {};
      const reference = String(beforeEntry.base ?? baseline.referenceContent ?? baseline.content ?? "");
      const sessionBase = String(beforeEntry.draft ?? baseline.content ?? reference);
      const entry = profile.id === next.activeProfileId ? (next.documents[document.id] || beforeEntry) : (profile.documents?.[document.id] || beforeEntry);
      const draft = String(entry.draft ?? sessionBase);
      const commentsBefore = beforeEntry.comments?.length ?? (profile.id === next.activeProfileId ? (session.commentCounts?.[document.id] || 0) : 0);
      const newComments = (entry.comments || []).slice(commentsBefore);
      if (reference !== draft || sessionBase !== draft || newComments.length) {
        const baseHash = await sha256Text(reference), sessionHash = await sha256Text(sessionBase), contentHash = await sha256Text(draft);
        const target = { resourceId: document.id, path: document.path, baseHash, algorithm: "sha256", encoding: "utf-8", operationModel: "atomic-text-ranges-v2", unit: "word-and-whitespace-token-hunks", offsetEncoding: "utf-16" };
        const sessionTarget = { resourceId: document.id, baseHash: sessionHash, algorithm: "sha256", operationModel: "atomic-text-ranges-v2", offsetEncoding: "utf-16" };
        const comments = newComments.map(comment => ({ ...clone(comment), anchorDescription: describeTextAnchor(comment.anchor) }));
        items.push({
          id: "contribution-" + items.length, docId: document.id, title: document.title, path: document.path,
          profileId: profile.id, profileName, scope: "operations", target,
          operations: buildTextOperations(reference, draft, document.id + "@" + baseHash, session.id),
          sessionTarget, sessionOperations: buildTextOperations(sessionBase, draft, document.id + "@" + sessionHash, session.id + "-session"),
          contentHash, comments, selected: true
        });
      }
    }
  }
  const oldPrompts = session.promptLibrary || [], newPrompts = next.promptLibrary || [];
  const oldById = new Map(oldPrompts.map(prompt => [prompt.id, prompt])), newById = new Map(newPrompts.map(prompt => [prompt.id, prompt]));
  for (const prompt of newPrompts) {
    const old = oldById.get(prompt.id);
    const reference = String(session.promptReferences?.[prompt.id] ?? old?.baseContent ?? (old?.kind === "personal" ? "" : old?.content ?? ""));
    const sessionBase = String(old?.content ?? ""), draft = String(prompt.content ?? "");
    if (!old || reference !== draft || sessionBase !== draft || old.name !== prompt.name || old.description !== prompt.description) {
      const baseHash = await sha256Text(reference), sessionHash = await sha256Text(sessionBase), contentHash = await sha256Text(draft);
      const target = { resourceId: "prompt:sha256:" + baseHash, promptId: prompt.id, baseHash, algorithm: "sha256", operationModel: "atomic-text-ranges-v2", unit: "word-and-whitespace-token-hunks", offsetEncoding: "utf-16", expectedState: old ? "present" : "absent" };
      items.push({
        id: "contribution-prompt-" + items.length, docId: "prompt:" + prompt.id, title: "Prompt : " + prompt.name, path: "prompt://" + prompt.id,
        profileId: next.activeProfileId, profileName: next.profiles.find(item => item.id === next.activeProfileId)?.name || "Personnalisation",
        scope: "operations", target, operations: buildTextOperations(reference, draft, "prompt@" + baseHash, session.id),
        sessionTarget: { resourceId: "prompt:" + prompt.id, baseHash: sessionHash, algorithm: "sha256" },
        sessionOperations: buildTextOperations(sessionBase, draft, "prompt-session@" + sessionHash, session.id + "-session"),
        contentHash, metadata: { name: { before: old?.name ?? null, after: prompt.name }, description: { before: old?.description ?? null, after: prompt.description } },
        comments: clone((prompt.comments || []).slice(old?.comments?.length || 0)), selected: true
      });
    }
  }
  for (const prompt of oldPrompts) {
    if (newById.has(prompt.id)) continue;
    const reference = String(session.promptReferences?.[prompt.id] ?? prompt.baseContent ?? prompt.content ?? ""), baseHash = await sha256Text(reference);
    items.push({
      id: "contribution-prompt-delete-" + items.length, docId: "prompt:" + prompt.id, title: "Supprimer le prompt : " + prompt.name, path: "prompt://" + prompt.id,
      scope: "operations", target: { resourceId: "prompt:sha256:" + baseHash, promptId: prompt.id, baseHash, algorithm: "sha256" },
      operations: [{ id: "prompt@" + baseHash + ":delete", type: "delete-resource", expectedHash: baseHash }],
      sessionOperations: [{ id: "prompt-session:" + prompt.id + ":delete", type: "delete-resource", expectedHash: await sha256Text(String(prompt.content ?? "")) }],
      comments: [], selected: true
    });
  }
  if (!items.length) throw new Error("Aucune modification ni nouveau commentaire n’a été détecté dans cette session.");
  const proposal = {
    schemaVersion: 2, id: createId("proposal-session"), docId: items[0].docId,
    title: "Session de personnalisation — " + productName, path: items[0].path,
    createdAt: new Date().toISOString(), sessionStartedAt: session.startedAt, status: "À transmettre",
    scope: "operations", items,
    traceLinks: clone(next.traceLinks.filter(link => !session.traceLinks?.some(old => old.createdAt === link.createdAt))),
    motivation: "Contribution de personnalisation — diff de référence reconstructible, diff de session explicatif et commentaires ancrés."
  };
  next.communityProposals.push(proposal);
  next.contributionSession = null;
  return { state: next, proposal };
}

export function createCommunityProposal(state, id, document, traceLinks = [], change = null) {
  const next = createWorkspaceState(state), entry = next.documents[id] || { base: "", draft: "", comments: [], history: [] };
  const item = { id: createId("contribution"), docId: id, title: document.title, path: document.path, profileId: next.activeProfileId,
    profileName: next.profiles.find(profile => profile.id === next.activeProfileId)?.name || "Personnalisation",
    scope: change?.scope === "selection" ? "selection" : "document", change: change?.scope === "selection" ? clone(change) : null,
    entry: clone(entry), selected: true };
  const proposal = { id: createId("proposal"), docId: id, title: document.title, path: document.path, createdAt: new Date().toISOString(),
    status: "À transmettre", motivation: "", scope: item.scope, change: item.change, entry: clone(entry), items: [item], traceLinks: clone(traceLinks) };
  next.communityProposals.push(proposal);
  return { state: next, proposal };
}

export function addProposalContribution(state, proposalId, id, document, entry, change = null, profileName = "Personnalisation") {
  const next = clone(createWorkspaceState(state)), proposal = next.communityProposals.find(item => item.id === proposalId);
  if (!proposal) throw new Error("Aucune proposition sélectionnée.");
  proposal.items ||= [{ id: "contribution-legacy", docId: proposal.docId, title: proposal.title, path: proposal.path, scope: proposal.scope || "document", change: proposal.change || null, entry: clone(proposal.entry), selected: true }];
  const item = { id: createId("contribution"), docId: id, title: document.title, path: document.path, profileId: next.activeProfileId, profileName,
    scope: change?.scope === "selection" ? "selection" : "document", change: change?.scope === "selection" ? clone(change) : null, entry: clone(entry), selected: true };
  proposal.items.push(item);
  return { state: next, item };
}

export function setProposalContributionSelected(state, proposalId, itemId, selected) {
  const next = clone(createWorkspaceState(state)), proposal = next.communityProposals.find(item => item.id === proposalId);
  if (!proposal) return next;
  proposal.items ||= [];
  const item = proposal.items.find(candidate => candidate.id === itemId);
  if (item) item.selected = !!selected;
  return next;
}

export function personalBackup(state) {
  const next = syncProfile(createWorkspaceState(state));
  return { format: "paillasse-personal-workspace", schemaVersion: 1, exportedAt: new Date().toISOString(), activeProfileId: next.activeProfileId,
    profiles: clone(next.profiles), documents: clone(next.documents), promptLibrary: clone(next.promptLibrary), activePromptId: next.activePromptId,
    traceLinks: clone(next.traceLinks), communityProposals: clone(next.communityProposals) };
}

export function restoreWorkspaceBackup(state, backup) {
  if (!backup || backup.format !== "paillasse-personal-workspace" || backup.schemaVersion !== 1
    || (!backup.documents && !Array.isArray(backup.profiles)) || !Array.isArray(backup.traceLinks)) throw new Error("Fichier de sauvegarde pAIllasse invalide.");
  const current = createWorkspaceState(state);
  const restored = createWorkspaceState({ ...current, profiles: backup.profiles, activeProfileId: backup.activeProfileId, documents: backup.documents || {},
    promptLibrary: backup.promptLibrary || [], activePromptId: backup.activePromptId || null, traceLinks: backup.traceLinks,
    communityProposals: Array.isArray(backup.communityProposals) ? backup.communityProposals : current.communityProposals });
  return { ...restored, activeMode: "production", contributionSession: null };
}

export function proposalMarkdown({ productName = "Application", document, entry, traceLinks = [], motivation = "", scope = "document", change = null, items = null } = {}) {
  const tick = String.fromCharCode(96);
  const fence = tick.repeat(3);
  const rows = (items?.length ? items : [{ title: document?.title, path: document?.path, scope, change, entry, selected: true }]).filter(item => item.selected !== false);
  const sections = rows.map((item, index) => {
    if (item.scope === "operations") {
      const target = item.target || {}, operations = item.operations || [], sessionTarget = item.sessionTarget || {};
      const comments = (item.comments || []).map(comment => "- Commentaire " + comment.nature + " : " + comment.text + (describeTextAnchor(comment.anchor) ? " — ancre : " + describeTextAnchor(comment.anchor) : ""));
      return [
        "## Ressource " + (index + 1) + " — " + item.title,
        "",
        "- Chemin : " + tick + item.path + tick,
        "- Identifiant stable : " + tick + (target.resourceId || item.docId) + tick,
        "- Hachage de référence (SHA-256) : " + tick + (target.baseHash || "") + tick,
        "- Hachage final : " + tick + (item.contentHash || "non applicable") + tick,
        "- Profil : " + (item.profileName || "Personnalisation"),
        "",
        "### Diff de référence",
        "",
        fence + "json",
        JSON.stringify({ target, operations, expectedFinalHash: item.contentHash || null, metadata: item.metadata || null }, null, 2),
        fence,
        "",
        "### Diff de session (historique explicatif)",
        "",
        fence + "json",
        JSON.stringify({ target: sessionTarget, operations: item.sessionOperations || [] }, null, 2),
        fence,
        "",
        ...comments
      ].join("\n");
    }
    const value = item.entry || {};
    return [
      "## Ressource " + (index + 1) + " — " + item.title,
      "",
      "- Chemin : " + tick + item.path + tick,
      "- Version de départ : " + String(value.base || "").length + " caractères",
      "- Version proposée : " + String(value.draft || "").length + " caractères"
    ].join("\n");
  }).join("\n\n");
  const traces = traceLinks.map(link => "- " + link.createdAt + " · " + (link.trace?.type || "trace")).join("\n") || "_Aucune trace._";
  return [
    "# Proposition de contribution — " + productName,
    "",
    "- Préparée le : " + new Date().toISOString(),
    "- Format : contribution versionnée avec diff de référence et empreinte de l’état final.",
    "- Application : vérifier le hachage de référence, appliquer les opérations, puis vérifier l’empreinte finale.",
    "",
    "## Motivation",
    motivation || "À compléter.",
    "",
    sections || "_Aucune contribution sélectionnée._",
    "",
    "## Traces associées",
    "",
    traces
  ].join("\n");
}

export const workspaceStorageKey = projectId => projectId ? "laboratory:workspace:" + projectId : "laboratory:workspace";

export async function loadWorkspace(db, productId, projectId = null) {
  const scoped = projectId ? await getSetting(db, productId, workspaceStorageKey(projectId)) : null;
  const global = scoped || (projectId ? await getSetting(db, productId, workspaceStorageKey(null)) : null);
  return createWorkspaceState(global || {});
}

export async function saveWorkspace(db, productId, projectId, state) {
  const normalized = syncProfile(createWorkspaceState(state));
  await putSetting(db, productId, workspaceStorageKey(projectId), normalized, { projectId: projectId || null });
  return normalized;
}
