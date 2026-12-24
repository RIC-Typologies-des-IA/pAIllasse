import test from "node:test";
import assert from "node:assert/strict";
import {
  createPromptLibraryState, getPromptContent, selectPrompt, updatePromptContent,
  createPersonalPrompt, renamePersonalPrompt, deletePersonalPrompt,
  createPromptProfile, switchPromptProfile, comparePromptProfiles
} from "../src/prompts/library.js";

const stateWithBuiltins = () => createPromptLibraryState({
  prompts: [
    { id: "standard", name: "Standard", kind: "builtin", content: "Common instructions" },
    { id: "local", name: "Local", kind: "builtin", content: "Local instructions" }
  ]
});

test("loads built-in prompts from a generic product configuration", () => {
  const state = stateWithBuiltins();
  assert.equal(state.prompts.length, 2);
  assert.equal(getPromptContent(state, "standard"), "Common instructions");
  assert.equal(state.activePromptId, null);
});

test("selects and edits a prompt as a profile-local override", () => {
  let state = selectPrompt(stateWithBuiltins(), "standard");
  state = updatePromptContent(state, "standard", "Customized instructions");
  assert.equal(getPromptContent(state, "standard"), "Customized instructions");
  assert.equal(getPromptContent(state, "standard", "profile-default"), "Customized instructions");
  assert.equal(state.prompts.find(prompt => prompt.id === "standard").content, "Common instructions");
});

test("creates, renames and deletes personal prompts", () => {
  let state = stateWithBuiltins();
  const created = createPersonalPrompt(state, { name: "My prompt", content: "Private instructions", description: "Personal variant" });
  state = created.state;
  assert.equal(getPromptContent(state, created.prompt.id), "Private instructions");
  state = renamePersonalPrompt(state, created.prompt.id, "Renamed prompt");
  assert.equal(state.prompts.find(prompt => prompt.id === created.prompt.id).name, "Renamed prompt");
  state = deletePersonalPrompt(state, created.prompt.id);
  assert.equal(state.prompts.some(prompt => prompt.id === created.prompt.id), false);
  assert.throws(() => renamePersonalPrompt(state, "standard", "Other"), /ne peuvent pas être renommés/);
  assert.throws(() => deletePersonalPrompt(state, "standard"), /ne peuvent pas être supprimés/);
});

test("rejects empty and duplicate prompt names", () => {
  const state = stateWithBuiltins();
  assert.throws(() => createPersonalPrompt(state, { name: " " }), /nom/);
  assert.throws(() => createPersonalPrompt(state, { name: "standard" }), /déjà ce nom/);
});

test("prompt profiles preserve independent overrides and selections", () => {
  let state = selectPrompt(stateWithBuiltins(), "standard");
  state = updatePromptContent(state, "standard", "Variant A");
  const profileA = state.activeProfileId;
  state = createPromptProfile(state, "Local variant");
  state = selectPrompt(state, "local");
  state = updatePromptContent(state, "local", "Variant B");
  const profileB = state.activeProfileId;
  assert.equal(getPromptContent(state, "standard", profileA), "Variant A");
  assert.equal(getPromptContent(state, "local", profileA), "Local instructions");
  assert.equal(getPromptContent(state, "local", profileB), "Variant B");
  assert.equal(getPromptContent(state, "standard", profileB), "Variant A");
  state = switchPromptProfile(state, profileA);
  assert.equal(state.activePromptId, "standard");
  state = switchPromptProfile(state, profileB);
  assert.equal(state.activePromptId, "local");
});

test("compares prompt profiles by their effective content", () => {
  let state = selectPrompt(stateWithBuiltins(), "standard");
  const first = state.activeProfileId;
  state = createPromptProfile(state, "Alternative");
  state = updatePromptContent(state, "standard", "Different instructions");
  const second = state.activeProfileId;
  const changes = comparePromptProfiles(state, first, second);
  assert.deepEqual(changes.map(item => item.promptId), ["standard"]);
  assert.equal(changes[0].left, "Common instructions");
  assert.equal(changes[0].right, "Different instructions");
});

test("rejects malformed persisted prompts and profiles", () => {
  assert.throws(() => createPromptLibraryState({
    prompts: [{ id: "broken", name: "Broken", kind: "builtin" }]
  }), /prompt invalide/);
  assert.throws(() => createPromptLibraryState({
    prompts: [{ id: "ok", name: "OK", kind: "builtin", content: "x" }],
    profiles: [{ id: "profile", name: "Profile", overrides: { ok: 42 } }]
  }), /variante de prompt doit être une chaîne/);
});

test("drops overrides for prompts removed from the product configuration", () => {
  const state = createPromptLibraryState({
    prompts: [{ id: "current", name: "Current", kind: "builtin", content: "base" }],
    profiles: [{ id: "profile", name: "Profile", activePromptId: "removed", overrides: { removed: "old", current: "custom" } }]
  });
  assert.equal(state.profiles[0].activePromptId, null);
  assert.deepEqual(state.profiles[0].overrides, { current: "custom" });
});

test("rejects unknown prompts and profiles", () => {
  const state = stateWithBuiltins();
  assert.throws(() => selectPrompt(state, "missing"), /Prompt introuvable/);
  assert.throws(() => switchPromptProfile(state, "missing"), /Profil de personnalisation introuvable/);
  assert.throws(() => comparePromptProfiles(state, "missing", "profile-default"), /deux profils valides/);
});
