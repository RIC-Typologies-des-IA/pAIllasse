import { loadProductConfig } from "./src/product-config.js";
import { loadProductPrompts } from "./src/prompts/product-prompts.js";
import {
  createPromptLibraryState, getPromptContent, selectPrompt, updatePromptContent,
  createPersonalPrompt, renamePersonalPrompt, deletePersonalPrompt,
  createPromptProfile, switchPromptProfile, comparePromptProfiles
} from "./src/prompts/library.js";
import {
  openProductDatabase, closeProductDatabase, get, put
} from "./src/storage/indexeddb.js";
import { mountInferenceUI } from "./inference-ui.js";
import { mountDocumentsUI } from "./documents-ui.js";
import { mountBlockEditorUI } from "./block-editor-ui.js";
import { mountChatUI } from "./chat-ui.js";

const byId = id => document.getElementById(id);
let productConfig = null;
let database = null;
let promptState = null;
let promptDirty = false;
let storageAvailable = false;

const promptStateKey = productId => "prompt-library:" + productId;

function applyProductPresentation() {
  const presentation = productConfig.presentation || {};
  const product = productConfig.product;
  const navigation = presentation.navigation || {};
  const themeDefaults = {
    ink: "#172b4d",
    background: "#f3f5f8",
    surface: "#ffffff",
    border: "#dce3ed",
    muted: "#58677c",
    accent: "#365578",
    accentStrong: "#173c64",
    accentSoft: "#e7eef7",
    focus: "#8db5df",
    danger: "#8d2424",
    dangerSoft: "#fce8e8"
  };
  const theme = presentation.theme || {};
  for (const [key, fallback] of Object.entries(themeDefaults)) {
    const cssKey = key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
    document.documentElement.style.setProperty("--ric-" + cssKey, theme[key] || fallback);
  }

  byId("brand-link").setAttribute("aria-label", `Accueil ${product.shortName || product.name}`);
  byId("shell-product-name").textContent = product.name;
  byId("workspace-eyebrow").textContent = presentation.workspaceTitle || "SOCLE PWA EXPÉRIMENTAL ET COLLABORATIF";
  byId("home-nav").textContent = navigation.home || "Accueil";
  byId("prompts-nav").textContent = navigation.prompts || "Prompts";
  byId("inference-nav").textContent = navigation.inference || "Moteurs";
  byId("documents-nav").textContent = navigation.documents || presentation.laboratoryTitle || "Laboratoire";
  byId("chat-nav").textContent = navigation.chat || "Conversations";
  byId("documents-title").textContent = presentation.laboratoryTitle || "Laboratoire";

  if (Array.isArray(presentation.principles)) {
    const list = byId("principles-list");
    list.replaceChildren();
    for (const principle of presentation.principles) {
      const article = document.createElement("article");
      const title = document.createElement("h2");
      title.textContent = principle.title;
      const description = document.createElement("p");
      description.textContent = principle.description;
      article.append(title, description);
      list.append(article);
    }
  }

  document.title = `${product.name} — Laboratoire IA du RIC`;
  document.querySelector('meta[name="description"]')?.setAttribute("content", product.description);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme.ink || themeDefaults.ink);
}

function setStatus(message, error = false) {
  byId("runtime-status").textContent = message;
  byId("runtime-status").classList.toggle("error", error);
}

function setPromptStatus(message, error = false) {
  byId("prompt-status").textContent = message;
  byId("prompt-status").classList.toggle("error", error);
}

function setView(view) {
  for (const section of document.querySelectorAll(".view")) section.hidden = section.id !== view + "-view";
  for (const button of document.querySelectorAll("[data-view]")) {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

function persistablePromptState() {
  return {
    id: promptStateKey(productConfig.storage.productId),
    productId: productConfig.storage.productId,
    profiles: promptState.profiles,
    personalPrompts: promptState.prompts.filter(prompt => prompt.kind === "personal"),
    activeProfileId: promptState.activeProfileId,
    activePromptId: promptState.activePromptId,
    updatedAt: new Date().toISOString()
  };
}

async function persistPromptState() {
  if (!storageAvailable || !database) throw new Error("Le stockage local n'est pas disponible ; les changements ne peuvent pas être conservés.");
  await put(database, "settings", persistablePromptState());
}

function currentPrompt() {
  return promptState?.prompts.find(prompt => prompt.id === promptState.activePromptId) || null;
}

function renderPromptEditor() {
  const promptSelect = byId("prompt-select");
  const profileSelect = byId("profile-select");
  promptSelect.replaceChildren();
  profileSelect.replaceChildren();

  for (const prompt of promptState.prompts) {
    const option = document.createElement("option");
    option.value = prompt.id;
    option.textContent = prompt.name;
    promptSelect.append(option);
  }
  for (const profile of promptState.profiles) {
    const option = document.createElement("option");
    option.value = profile.id;
    option.textContent = profile.name;
    profileSelect.append(option);
  }
  for (const selectId of ["compare-profile-left", "compare-profile-right"]) {
    const select = byId(selectId);
    const previous = select.value;
    select.replaceChildren();
    for (const profile of promptState.profiles) {
      const option = document.createElement("option");
      option.value = profile.id;
      option.textContent = profile.name;
      select.append(option);
    }
    select.value = selectId.endsWith("right")
      ? promptState.activeProfileId
      : (promptState.profiles.some(profile => profile.id === previous) ? previous : promptState.profiles[0]?.id);
    select.disabled = promptState.profiles.length < 2 || !storageAvailable;
  }
  byId("compare-profiles").disabled = promptState.profiles.length < 2;

  const prompt = currentPrompt();
  promptSelect.value = prompt?.id || "";
  profileSelect.value = promptState.activeProfileId || "";
  byId("prompt-editor").value = prompt ? getPromptContent(promptState, prompt.id) : "";
  byId("prompt-editor").disabled = !prompt;
  byId("prompt-editor").readOnly = !storageAvailable;
  byId("save-prompt").disabled = !prompt || !storageAvailable;
  byId("prompt-name").value = prompt?.name || "";
  byId("prompt-name").disabled = !prompt || prompt.kind !== "personal" || !storageAvailable;
  byId("rename-prompt").disabled = !prompt || prompt.kind !== "personal" || !storageAvailable;
  byId("delete-prompt").disabled = !prompt || prompt.kind !== "personal" || !storageAvailable;
  for (const id of ["create-prompt-name", "create-prompt-content", "create-profile-name"]) {
    byId(id).disabled = !storageAvailable;
  }
  for (const button of document.querySelectorAll("#create-prompt-form button, #create-profile-form button")) {
    button.disabled = !storageAvailable;
  }
  if (!prompt) setPromptStatus("Aucun prompt n'est déclaré par ce produit. Vous pouvez en créer un personnel.");
}

async function saveAndReport(message) {
  if (!storageAvailable) {
    promptDirty = false;
    setPromptStatus("Lecture seule : " + message);
    return;
  }
  try {
    await persistPromptState();
    promptDirty = false;
    setPromptStatus(message);
  } catch (error) {
    setPromptStatus(error.message, true);
  }
}

function confirmDiscard() {
  return !promptDirty || window.confirm("Des modifications ne sont pas enregistrées. Les abandonner ?");
}

async function initializePromptLibrary() {
  const productPrompts = await loadProductPrompts(productConfig);
  let stored = null;
  if (storageAvailable && database) {
    try { stored = await get(database, "settings", promptStateKey(productConfig.storage.productId)); }
    catch (error) {
      storageAvailable = false;
      closeProductDatabase(database);
      database = null;
      setPromptStatus("Bibliothèque en lecture seule : " + error.message, true);
    }
  }
  const personalPrompts = Array.isArray(stored?.personalPrompts)
    ? stored.personalPrompts.filter(prompt => prompt && prompt.kind === "personal" && typeof prompt.id === "string")
    : [];
  try {
    promptState = createPromptLibraryState({
      prompts: [...productPrompts.prompts, ...personalPrompts],
      profiles: stored?.profiles,
      activeProfileId: stored?.activeProfileId,
      activePromptId: stored?.activePromptId
    });
  } catch (error) {
    promptState = createPromptLibraryState({ prompts: productPrompts.prompts });
    setPromptStatus("Données locales de prompts invalides : elles sont conservées sans être écrasées. " + error.message, true);
  }
  if (!promptState.activePromptId && promptState.prompts.length) {
    promptState = selectPrompt(promptState, promptState.prompts[0].id);
  }
  renderPromptEditor();
  if (!storageAvailable) setPromptStatus("Bibliothèque en lecture seule : le stockage local est indisponible.", true);
  else if (stored) setPromptStatus("Vos profils et variantes locales ont été rechargés.");
  else setPromptStatus("Les prompts du produit sont prêts. Vos variantes seront enregistrées localement.");
}

function bindPromptEvents() {
  byId("prompt-select").addEventListener("change", async event => {
    if (!confirmDiscard()) { event.target.value = promptState.activePromptId || ""; return; }
    try {
      promptState = selectPrompt(promptState, event.target.value);
      promptDirty = false;
      renderPromptEditor();
      await saveAndReport("Prompt sélectionné.");
    } catch (error) { setPromptStatus(error.message, true); }
  });

  byId("profile-select").addEventListener("change", async event => {
    if (!confirmDiscard()) { event.target.value = promptState.activeProfileId; return; }
    try {
      promptState = switchPromptProfile(promptState, event.target.value);
      promptDirty = false;
      renderPromptEditor();
      await saveAndReport("Profil activé.");
    } catch (error) { setPromptStatus(error.message, true); }
  });

  byId("prompt-editor").addEventListener("input", () => {
    promptDirty = true;
    setPromptStatus("Modifications non enregistrées.");
  });

  byId("save-prompt").addEventListener("click", async () => {
    try {
      promptState = updatePromptContent(promptState, promptState.activePromptId, byId("prompt-editor").value);
      await saveAndReport("Variante enregistrée dans ce profil.");
      renderPromptEditor();
    } catch (error) { setPromptStatus(error.message, true); }
  });

  byId("create-prompt-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!confirmDiscard()) return;
    try {
      promptState = createPersonalPrompt(promptState, {
        name: byId("create-prompt-name").value,
        content: byId("create-prompt-content").value
      }).state;
      promptDirty = false;
      event.target.reset();
      renderPromptEditor();
      await saveAndReport("Prompt personnel créé.");
    } catch (error) { setPromptStatus(error.message, true); }
  });

  byId("create-profile-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!confirmDiscard()) return;
    try {
      promptState = createPromptProfile(promptState, byId("create-profile-name").value);
      promptDirty = false;
      event.target.reset();
      renderPromptEditor();
      await saveAndReport("Profil créé à partir de la configuration courante.");
    } catch (error) { setPromptStatus(error.message, true); }
  });

  byId("rename-prompt").addEventListener("click", async () => {
    try {
      promptState = renamePersonalPrompt(promptState, promptState.activePromptId, byId("prompt-name").value);
      await saveAndReport("Prompt renommé.");
      renderPromptEditor();
    } catch (error) { setPromptStatus(error.message, true); }
  });

  byId("compare-profiles").addEventListener("click", () => {
    const output = byId("profile-comparison");
    output.replaceChildren();
    try {
      const changes = comparePromptProfiles(
        promptState,
        byId("compare-profile-left").value,
        byId("compare-profile-right").value
      );
      if (!changes.length) {
        const message = document.createElement("p");
        message.textContent = "Aucune différence entre ces deux profils.";
        output.append(message);
        return;
      }
      for (const change of changes) {
        const article = document.createElement("article");
        const title = document.createElement("h3");
        title.textContent = change.name;
        const columns = document.createElement("div");
        columns.className = "comparison-columns";
        for (const [label, value] of [["Référence", change.left], ["Variante", change.right]]) {
          const section = document.createElement("section");
          const heading = document.createElement("h4");
          heading.textContent = label;
          const pre = document.createElement("pre");
          pre.textContent = value;
          section.append(heading, pre);
          columns.append(section);
        }
        article.append(title, columns);
        output.append(article);
      }
    } catch (error) {
      const message = document.createElement("p");
      message.textContent = error.message;
      output.append(message);
    }
  });

  byId("delete-prompt").addEventListener("click", async () => {
    if (!window.confirm("Supprimer ce prompt personnel et ses variantes dans tous les profils ?")) return;
    try {
      promptState = deletePersonalPrompt(promptState, promptState.activePromptId);
      if (!promptState.activePromptId && promptState.prompts.length) {
        promptState = selectPrompt(promptState, promptState.prompts[0].id);
      }
      promptDirty = false;
      renderPromptEditor();
      await saveAndReport("Prompt personnel supprimé.");
    } catch (error) { setPromptStatus(error.message, true); }
  });
}

async function start() {
  byId("runtime-version").textContent = window.PAILLASSE_VERSION ? `v${window.PAILLASSE_VERSION}` : "";
  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => {
      if (button.dataset.view === "prompts" && !productConfig?.capabilities?.promptLibrary) return;
      if (button.dataset.view === "inference" && !(productConfig?.inference?.tasks?.length)) return;
      if (button.dataset.view === "documents" && !(productConfig?.documents?.length)) return;
      if (button.dataset.view === "chat" && productConfig?.capabilities?.chat !== true) return;
      if (promptDirty && !confirmDiscard()) return;
      setView(button.dataset.view);
    });
  }

  try {
    productConfig = await loadProductConfig({ runtimeVersion: window.PAILLASSE_VERSION || "0.1.0" });
    applyProductPresentation();
    byId("product-name").textContent = productConfig.product.name;
    byId("product-tagline").textContent = productConfig.product.tagline || productConfig.product.description;
    byId("product-description").textContent = productConfig.product.description;
    const hasPromptLibrary = productConfig.capabilities.promptLibrary === true;
    const hasChat = productConfig.capabilities.chat === true;
    const inferenceTasks = productConfig.inference?.tasks || [];
    const productDocuments = productConfig.documents || [];
    const hasDocuments = productDocuments.length > 0;
    byId("prompts-nav").hidden = !hasPromptLibrary;
    byId("inference-nav").hidden = inferenceTasks.length === 0;
    byId("documents-nav").hidden = !hasDocuments;
    byId("chat-nav").hidden = !hasChat;
    const laboratoryTitle = productConfig.presentation?.laboratoryTitle || "Laboratoire";
    byId("documents-title").textContent = laboratoryTitle;
    document.documentElement.dataset.product = productConfig.product.id;
    setStatus(`Configuration « ${productConfig.product.id} » chargée et validée.`);

    if (hasPromptLibrary || inferenceTasks.length || hasDocuments || hasChat) {
      try {
        database = await openProductDatabase({ productId: productConfig.storage.productId });
        storageAvailable = true;
      } catch (error) {
        database = null;
        storageAvailable = false;
        console.warn("Stockage local indisponible :", error);
      }
    }
    if (hasPromptLibrary) {
      bindPromptEvents();
      try { await initializePromptLibrary(); }
      catch (error) { setPromptStatus(error.message, true); }
    }
    if (inferenceTasks.length) {
      try { await mountInferenceUI({ productConfig, database, storageAvailable }); }
      catch (error) {
        byId("inference-status").textContent = error.message;
        byId("inference-status").classList.add("error");
      }
    }
    if (hasChat) {
      try { await mountChatUI({ productConfig, database, storageAvailable }); }
      catch (error) {
        byId("chat-status").textContent = error.message;
        byId("chat-status").classList.add("error");
      }
    }
    if (hasDocuments) {
      try { await mountDocumentsUI({ productConfig, database, storageAvailable }); }
      catch (error) {
        byId("document-status").textContent = error.message;
        byId("document-status").classList.add("error");
      }
      try { await mountBlockEditorUI({ database, storageAvailable }); }
      catch (error) {
        byId("block-document-status").textContent = error.message;
        byId("block-document-status").classList.add("error");
      }
    }
  } catch (error) {
    setStatus(error.message, true);
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" })
      .catch(error => console.warn("Enregistrement du service worker impossible :", error));
  }
}

window.addEventListener("pagehide", () => closeProductDatabase(database));
start();
