const clone = value => JSON.parse(JSON.stringify(value ?? null));
const newId = prefix => prefix + "-" + (globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2));

function promptById(state, promptId) {
  return state.prompts.find(prompt => prompt.id === promptId);
}

function activeProfile(state) {
  return state.profiles.find(profile => profile.id === state.activeProfileId);
}

export function createPromptLibraryState(value = {}) {
  const prompts = Array.isArray(value.prompts) ? clone(value.prompts) : [];
  if (prompts.some(prompt => !prompt || typeof prompt.id !== "string" || !prompt.id ||
      typeof prompt.name !== "string" || !prompt.name.trim() ||
      !["builtin", "personal"].includes(prompt.kind) || typeof prompt.content !== "string")) {
    throw new Error("La bibliothèque contient un prompt invalide.");
  }
  const promptIds = new Set(prompts.map(prompt => prompt.id));
  const promptNames = prompts.map(prompt => prompt.name.toLocaleLowerCase());
  if (promptIds.size !== prompts.length || new Set(promptNames).size !== promptNames.length) {
    throw new Error("La bibliothèque contient des identifiants ou des noms de prompts en doublon.");
  }

  const profiles = Array.isArray(value.profiles) && value.profiles.length
    ? clone(value.profiles)
    : [{ id: "profile-default", name: "Default", activePromptId: null, overrides: {} }];
  if (profiles.some(profile => !profile || typeof profile.id !== "string" || !profile.id ||
      typeof profile.name !== "string" || !profile.name.trim() ||
      (profile.activePromptId !== null && profile.activePromptId !== undefined && typeof profile.activePromptId !== "string") ||
      (profile.overrides !== undefined && (!profile.overrides || typeof profile.overrides !== "object" || Array.isArray(profile.overrides))))) {
    throw new Error("La bibliothèque contient un profil invalide.");
  }
  if (new Set(profiles.map(profile => profile.id)).size !== profiles.length ||
      new Set(profiles.map(profile => profile.name.toLocaleLowerCase())).size !== profiles.length) {
    throw new Error("La bibliothèque contient des identifiants ou des noms de profils en doublon.");
  }
  for (const profile of profiles) {
    profile.overrides ||= {};
    for (const [promptId, content] of Object.entries(profile.overrides)) {
      if (!promptIds.has(promptId)) delete profile.overrides[promptId];
      else if (typeof content !== "string") throw new Error("Une variante de prompt doit être une chaîne.");
    }
    if (profile.activePromptId && !promptIds.has(profile.activePromptId)) profile.activePromptId = null;
  }

  const activeProfileId = profiles.some(profile => profile.id === value.activeProfileId)
    ? value.activeProfileId : profiles[0].id;
  const profile = profiles.find(item => item.id === activeProfileId);
  const requestedPromptId = profile.activePromptId ?? value.activePromptId ?? null;
  const activePromptId = prompts.some(prompt => prompt.id === requestedPromptId) ? requestedPromptId : null;
  profile.activePromptId = activePromptId;
  return { schemaVersion: 1, prompts, profiles, activeProfileId, activePromptId };
}

export function getPromptContent(state, promptId, profileId = state.activeProfileId) {
  const normalized = createPromptLibraryState(state);
  const prompt = promptById(normalized, promptId);
  if (!prompt) throw new Error("Prompt introuvable.");
  const profile = normalized.profiles.find(item => item.id === profileId);
  return profile && Object.hasOwn(profile.overrides, promptId)
    ? profile.overrides[promptId]
    : String(prompt.content ?? "");
}

export function selectPrompt(state, promptId) {
  const next = clone(createPromptLibraryState(state));
  if (!promptById(next, promptId)) throw new Error("Prompt introuvable.");
  next.activePromptId = promptId;
  activeProfile(next).activePromptId = promptId;
  return next;
}

export function updatePromptContent(state, promptId, content) {
  const next = clone(createPromptLibraryState(state));
  if (!promptById(next, promptId)) throw new Error("Prompt introuvable.");
  if (typeof content !== "string") throw new TypeError("Le contenu du prompt doit être une chaîne.");
  activeProfile(next).overrides[promptId] = content;
  next.activePromptId = promptId;
  activeProfile(next).activePromptId = promptId;
  activeProfile(next).updatedAt = new Date().toISOString();
  return next;
}

export function createPersonalPrompt(state, { name, content = "", description = "" } = {}) {
  const next = clone(createPromptLibraryState(state));
  const label = String(name ?? "").trim();
  if (!label) throw new Error("Donnez un nom au prompt.");
  if (next.prompts.some(prompt => prompt.name.toLocaleLowerCase() === label.toLocaleLowerCase())) {
    throw new Error("Un prompt porte déjà ce nom.");
  }
  const timestamp = new Date().toISOString();
  const prompt = {
    id: newId("personal-prompt"), name: label, description: String(description).trim(),
    kind: "personal", content: String(content), createdAt: timestamp, updatedAt: timestamp
  };
  next.prompts.push(prompt);
  next.activePromptId = prompt.id;
  activeProfile(next).activePromptId = prompt.id;
  return { state: next, prompt };
}

export function renamePersonalPrompt(state, promptId, name) {
  const next = clone(createPromptLibraryState(state));
  const prompt = promptById(next, promptId);
  const label = String(name ?? "").trim();
  if (!prompt) throw new Error("Prompt introuvable.");
  if (prompt.kind !== "personal") throw new Error("Les prompts fournis par le produit ne peuvent pas être renommés.");
  if (!label) throw new Error("Donnez un nom au prompt.");
  if (next.prompts.some(item => item.id !== promptId && item.name.toLocaleLowerCase() === label.toLocaleLowerCase())) {
    throw new Error("Un prompt porte déjà ce nom.");
  }
  prompt.name = label;
  prompt.updatedAt = new Date().toISOString();
  return next;
}

export function deletePersonalPrompt(state, promptId) {
  const next = clone(createPromptLibraryState(state));
  const prompt = promptById(next, promptId);
  if (!prompt) throw new Error("Prompt introuvable.");
  if (prompt.kind !== "personal") throw new Error("Les prompts fournis par le produit ne peuvent pas être supprimés.");
  next.prompts = next.prompts.filter(item => item.id !== promptId);
  for (const profile of next.profiles) {
    delete profile.overrides[promptId];
    if (profile.activePromptId === promptId) profile.activePromptId = null;
  }
  if (next.activePromptId === promptId) next.activePromptId = null;
  return next;
}

export function createPromptProfile(state, name) {
  const next = clone(createPromptLibraryState(state));
  const label = String(name ?? "").trim();
  if (!label) throw new Error("Donnez un nom au profil.");
  if (next.profiles.some(profile => profile.name.toLocaleLowerCase() === label.toLocaleLowerCase())) {
    throw new Error("Un profil porte déjà ce nom.");
  }
  const current = activeProfile(next);
  const profile = {
    id: newId("profile"), name: label,
    activePromptId: next.activePromptId,
    overrides: clone(current?.overrides || {}),
    createdAt: new Date().toISOString()
  };
  next.profiles.push(profile);
  next.activeProfileId = profile.id;
  return next;
}

export function switchPromptProfile(state, profileId) {
  const next = clone(createPromptLibraryState(state));
  const profile = next.profiles.find(item => item.id === profileId);
  if (!profile) throw new Error("Profil de personnalisation introuvable.");
  next.activeProfileId = profileId;
  next.activePromptId = profile.activePromptId || null;
  return next;
}

export function comparePromptProfiles(state, leftProfileId, rightProfileId) {
  const normalized = createPromptLibraryState(state);
  const left = normalized.profiles.find(profile => profile.id === leftProfileId);
  const right = normalized.profiles.find(profile => profile.id === rightProfileId);
  if (!left || !right) throw new Error("Sélectionnez deux profils valides.");
  return normalized.prompts.map(prompt => {
    const leftContent = getPromptContent(normalized, prompt.id, leftProfileId);
    const rightContent = getPromptContent(normalized, prompt.id, rightProfileId);
    return { promptId: prompt.id, name: prompt.name, left: leftContent, right: rightContent, changed: leftContent !== rightContent };
  }).filter(item => item.changed);
}
