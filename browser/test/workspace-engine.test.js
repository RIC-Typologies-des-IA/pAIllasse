import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  addComment,
  addTraceLink,
  applyRgaOperations,
  beginContributionSession,
  buildContributionSessionProposal,
  buildTextOperations,
  checkpointDraft,
  compareProfiles,
  createProfile,
  createPrompt,
  createWorkspaceState,
  deletePrompt,
  loadWorkspace,
  mergeProductPrompts,
  personalBackup,
  proposalMarkdown,
  renamePrompt,
  restoreProduction,
  restoreWorkspaceBackup,
  saveDraft,
  saveWorkspace,
  selectPrompt,
  switchProfile,
  updatePromptContent,
  workspaceStorageKey
} from "../src/workspace/engine.js";
import { restoreLegacyIcareBackup } from "../src/workspace/legacy-icare-backup.js";
import { createSectionAnchor } from "../src/documents/text-anchors.js";
import { openPaillasseDatabase } from "../src/storage/indexeddb.js";

test("normalizes the workspace while preserving unknown historical metadata", () => {
  const state = createWorkspaceState({
    schemaVersion: 5,
    customExtension: { retained: true },
    documents: { doc: { base: "base", draft: "draft", comments: [] } }
  });
  assert.equal(state.schemaVersion, 6);
  assert.equal(state.customExtension.retained, true);
  assert.equal(state.documents.doc.draft, "draft");
  assert.equal(state.activeProfileId, "profile-default");
});

test("manages personal prompts and protects product-provided prompts", () => {
  let state = createWorkspaceState({
    promptLibrary: [{ id: "builtin", name: "Produit", kind: "builtin", content: "fixed" }]
  });
  state = createPrompt(state, "Mon prompt", "contenu initial", "description");
  const id = state.activePromptId;
  state = updatePromptContent(state, id, "contenu modifié");
  state = renamePrompt(state, id, "Mon prompt renommé");
  state = selectPrompt(state, "builtin");
  assert.throws(() => updatePromptContent(state, "builtin", "nouveau"), /lecture seule/);
  assert.throws(() => renamePrompt(state, "builtin", "autre"), /ne peuvent pas être renommés/);
  assert.throws(() => deletePrompt(state, "builtin"), /ne peuvent pas être supprimés/);
  state = selectPrompt(state, id);
  state = deletePrompt(state, id);
  assert.equal(state.promptLibrary.some(prompt => prompt.id === id), false);
  assert.equal(state.activePromptId, null);
});

test("merges product prompt presets without overwriting personal prompts", () => {
  const state = createWorkspaceState({ promptLibrary: [
    { id: "personal", name: "Personnel", kind: "personal", content: "custom" }
  ] });
  const merged = mergeProductPrompts(state, {
    defaultId: "system",
    items: [{ id: "system", name: "Système", kind: "builtin", content: "base" }]
  });
  assert.equal(merged.activePromptId, "system");
  assert.deepEqual(merged.promptLibrary.map(prompt => prompt.id), ["system", "personal"]);
  assert.throws(() => updatePromptContent(merged, "system", "modified"), /lecture seule/);
  assert.throws(() => mergeProductPrompts(createWorkspaceState({
    promptLibrary: [{ id: "system", name: "Collision", kind: "personal", content: "x" }]
  }), { items: [{ id: "system", name: "Système", kind: "builtin", content: "base" }] }), /identifiant réservé/);
});

test("creates isolated profiles and compares their document variants", () => {
  let state = createWorkspaceState({ documents: { doc: { base: "A", draft: "A", comments: [] } } });
  state = saveDraft(state, "doc", "A", "B");
  const firstProfileId = state.activeProfileId;
  state = createProfile(state, "Variante");
  const secondProfileId = state.activeProfileId;
  state = saveDraft(state, "doc", "A", "C");
  const differences = compareProfiles(state, firstProfileId, secondProfileId);
  assert.equal(differences[0].left.draft, "B");
  assert.equal(differences[0].right.draft, "C");
  state = switchProfile(state, firstProfileId);
  assert.equal(state.documents.doc.draft, "B");
});

test("checkpoints, restores and anchors comments to a document section", () => {
  const base = "# Intro {#intro}\nTexte initial.\n## Détail {#detail}\nContenu.";
  let state = createWorkspaceState({ documents: { doc: { base, draft: base, comments: [], history: [] } } });
  state = saveDraft(state, "doc", base, base.replace("Contenu.", "Contenu modifié."));
  state = checkpointDraft(state, "doc", "Version A");
  const anchor = createSectionAnchor(state.documents.doc.draft, "detail");
  const added = addComment(state, "doc", "Préciser cette section", "question", anchor);
  state = added.state;
  assert.equal(state.documents.doc.comments[0].anchor.sectionId, "detail");
  assert.equal(state.documents.doc.history[0].label, "Version A");
  state = restoreProduction(state, "doc");
  assert.equal(state.documents.doc.draft, base);
  assert.equal(state.documents.doc.comments.length, 1);
  assert.equal(state.documents.doc.history.length, 1);
});

test("reconstructs atomic text operations and refuses a stale base hash", async () => {
  const base = "Bonjour, monde !";
  const draft = "Bonjour, beau monde !";
  const operations = buildTextOperations(base, draft, "doc", "session");
  const hash = await (await import("../src/workspace/engine.js")).sha256Text(base);
  assert.equal(await applyRgaOperations(base, hash, operations, "doc"), draft);
  await assert.rejects(() => applyRgaOperations("Autre texte", hash, operations, "doc"), /Version de départ différente/);
});

test("builds a contribution dossier with section comments, document changes and prompt changes", async () => {
  const base = "# Introduction {#intro}\nTexte initial.\n## Détail {#detail}\nContenu.";
  let state = createWorkspaceState({
    activeMode: "laboratory",
    documents: { doc: { base, draft: base, comments: [], history: [] } },
    promptLibrary: [{ id: "personal", name: "Prompt", kind: "personal", content: "Ancien prompt", comments: [] }]
  });
  state = beginContributionSession(state, {
    doc: { content: base, referenceContent: base, comments: [] }
  });
  const draft = base.replace("Contenu.", "Contenu enrichi.");
  state = saveDraft(state, "doc", base, draft);
  state = addComment(state, "doc", "Ajouter un exemple", "amélioration", createSectionAnchor(draft, "detail")).state;
  state = updatePromptContent(state, "personal", "Nouveau prompt");
  state = addTraceLink(state, { docId: "doc", trace: { type: "llm" } }).state;
  const built = await buildContributionSessionProposal(state, [{ id: "doc", title: "Document", path: "docs/example.md" }], { productName: "Laboratoire" });
  assert.equal(built.state.contributionSession, null);
  assert.equal(built.proposal.items.length, 2);
  const documentItem = built.proposal.items.find(item => item.docId === "doc");
  assert.equal(documentItem.comments[0].anchorDescription, "Section « Détail »");
  const markdown = proposalMarkdown({ productName: "Laboratoire", document: { title: "Document", path: "docs/example.md" }, items: built.proposal.items });
  assert.match(markdown, /Section « Détail »/);
  assert.match(markdown, /Diff de référence/);
  assert.match(markdown, /Nouveau prompt/);
});

test("exports and restores generic backups and adapts historical ICARE backups", () => {
  let state = createWorkspaceState({
    documents: { doc: { base: "base", draft: "draft", comments: [] } },
    traceLinks: [{ trace: { type: "llm" } }],
    communityProposals: [{ id: "proposal-1" }]
  });
  const backup = personalBackup(state);
  assert.equal(backup.format, "paillasse-personal-workspace");
  const restored = restoreWorkspaceBackup(createWorkspaceState(), backup);
  assert.equal(restored.documents.doc.draft, "draft");
  assert.equal(restored.communityProposals[0].id, "proposal-1");
  const legacy = restoreLegacyIcareBackup(state, {
    format: "icare-personal-customizations",
    schemaVersion: 3,
    documents: { old: { base: "a", draft: "b" } },
    profiles: [],
    traceLinks: []
  });
  assert.equal(legacy.documents.old.draft, "b");
  assert.equal(legacy.communityProposals[0].id, "proposal-1");
});

test("loads scoped workspaces with a global fallback and isolates products", async () => {
  const db = await openPaillasseDatabase({ name: "workspace-test-" + crypto.randomUUID() });
  await saveWorkspace(db, "org.ric.product-a", null, createWorkspaceState({ documents: { doc: { base: "global", draft: "global" } } }));
  const personal = await loadWorkspace(db, "org.ric.product-a");
  assert.equal(personal.documents.doc.draft, "global");
  const inherited = await loadWorkspace(db, "org.ric.product-a", "project-1");
  assert.equal(inherited.documents.doc.draft, "global");
  await saveWorkspace(db, "org.ric.product-a", "project-1", saveDraft(inherited, "doc", "global", "scoped"));
  assert.equal((await loadWorkspace(db, "org.ric.product-a", "project-1")).documents.doc.draft, "scoped");
  assert.equal((await loadWorkspace(db, "org.ric.product-a", "project-2")).documents.doc.draft, "global");
  assert.equal((await loadWorkspace(db, "org.ric.product-b", "project-1")).documents.doc, undefined);
  assert.equal(workspaceStorageKey("project-1"), "laboratory:workspace:project-1");
  db.close();
});
