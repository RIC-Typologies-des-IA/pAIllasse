import { createDefaultInferenceRegistry } from "../inference/providers/index.js";
import { listProviderPresets, getProviderPreset } from "../inference/provider-presets.js";
import { assessCatalogCapabilities } from "../inference/model-capabilities.js";
import {
  loadInferenceProfiles, saveInferenceProfile, removeInferenceProfile, credentialForProfile,
  revokeInferenceProfileBrowserCredentialConsent
} from "../inference/profile-store.js";
import { createLocalParticipantIdentity } from "../collaboration/identity-vault.js";
import { ensureMachineIdentity, inferenceEngineId, loadLinkedParticipantIdentity, approveMachineLinkRequest } from "../collaboration/machine-identity.js";
import { connectPersonalGateway } from "../gateways/personal.js";
import { createCapabilityRouter } from "../gateways/router.js";
import { listGateways, getGatewayRouteSelection, resolveGatewayRoute, revokeGateway, disconnectGateway, setGatewayRoute } from "../gateways/registry.js";
import {
  createConversationRecord, listConversations, appendConversationMessage,
  listConversationMessages, updateConversationInference, updateConversationPrompt, PRODUCT_PROMPT_OVERRIDE
} from "../chat/conversations.js";
import {
  loadWorkspace, saveWorkspace, mergeProductPrompts, selectPrompt,
  createPrompt, updatePromptContent, renamePrompt, deletePrompt
} from "../workspace/engine.js";
import {
  getConversation, putConversation, putConversationMessage
} from "../storage/indexeddb.js";

const element = (tag, className = "", text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const button = (label, className, action) => {
  const node = element("button", className, label);
  node.type = "button";
  if (action) node.addEventListener("click", action);
  return node;
};
const field = (labelText, control) => {
  const label = element("label", "form-field");
  label.append(element("span", "", labelText), control);
  return label;
};
const now = () => new Date().toISOString();
const providerIdForPreset = preset => preset.protocol === "anthropic"
  ? "anthropic" : preset.protocol === "lemonade" ? "lemonade" : "openai-compatible";

function responseText(response) {
  if (typeof response?.content === "string") return response.content;
  const assistantContent = response?.choices?.[0]?.message?.content;
  if (typeof assistantContent === "string") return assistantContent;
  if (Array.isArray(response?.content)) {
    return response.content.filter(part => part?.type === "text").map(part => part.text || "").join("\n");
  }
  return typeof response === "string" ? response : JSON.stringify(response ?? "");
}

function statusLabel(status) {
  return ({ streaming: "Génération…", complete: "", error: "Échec", stopped: "Interrompu" })[status] || "";
}

export async function renderChatWorkspace({ root, product, storageState, onOpenDocuments, onOpenProjects, presentationControls, gatewayContext = null, initialDocumentContext = null }) {
  const database = storageState.db;
  const productId = product.id;
  const machine = await ensureMachineIdentity(database, productId);
  const identity = await createLocalParticipantIdentity(database, productId);
  const linkedIdentity = await loadLinkedParticipantIdentity(database, productId);
  const actorId = linkedIdentity?.identityId || identity.identityId || identity.id;
  const registry = createDefaultInferenceRegistry();
  const gatewaySessions = gatewayContext?.sessions || new Map();
  const gatewayConnections = gatewayContext?.connections || new Map();
  const capabilityRouter = gatewayContext?.router || createCapabilityRouter({
    db: database, productId,
    getSessionToken: gatewayId => {
      const session = gatewaySessions.get(gatewayId);
      if (!session) throw new Error("Reconnectez la gateway depuis le panneau Gateways.");
      return session.getSessionToken();
    }
  });
  const policy = {
    taskId: "conversation",
    allowedScopes: ["personal"],
    allowedVisibilities: { personal: ["private"] }
  };
  let workspaceState = await loadWorkspace(database, productId);
  workspaceState = mergeProductPrompts(workspaceState, product.prompts);
  const chatPrompts = () => workspaceState.promptLibrary.filter(prompt => prompt.task !== "scoring");
  if (workspaceState.activePromptId && !chatPrompts().some(prompt => prompt.id === workspaceState.activePromptId)) {
    workspaceState = { ...workspaceState, activePromptId: chatPrompts()[0]?.id || null };
  }
  workspaceState = await saveWorkspace(database, productId, null, workspaceState);
  let profiles = await loadInferenceProfiles(database, product, { machineId: machine.machineId });
  let conversations = await listConversations(database, productId, { actorId });
  let activeConversation = null;
  let messages = [];
  let activeProfileId = "";
  let controller = null;
  let busy = false;
  let documentContext = normalizeDocumentContext(initialDocumentContext);

  const shell = element("div", "chat-workspace");
  const sidebar = element("aside", "chat-sidebar");
  const sidebarHeader = element("div", "chat-sidebar-header");
  const conversationList = element("nav", "conversation-list");
  conversationList.setAttribute("aria-label", "Conversations");
  const main = element("section", "chat-main");
  const mainHeader = element("div", "chat-main-header");
  const title = element("h1", "chat-title", "Nouvelle conversation");
  const headerActions = element("div", "chat-header-actions");
  const promptSelect = element("select", "chat-prompt-select");
  promptSelect.setAttribute("aria-label", "Prompt de cette conversation");
  const promptSettingsButton = button("Prompts", "button button-secondary", () => openPromptSettings());
  const profileSelect = element("select", "chat-profile-select");
  profileSelect.setAttribute("aria-label", "Moteur et modèle de cette conversation");
  const configureButton = button("Moteurs", "button button-secondary", () => openProviderSettings());
  headerActions.append(promptSelect, promptSettingsButton, profileSelect, configureButton);
  mainHeader.append(title, headerActions);
  const messageList = element("div", "chat-messages");
  messageList.setAttribute("aria-live", "polite");
  const emptyState = element("div", "chat-empty-state");
  const composer = element("form", "chat-composer");
  const documentContextPanel = element("section", "chat-document-context");
  const textarea = element("textarea", "chat-input");
  textarea.rows = 2;
  textarea.placeholder = "Écrire un message…";
  textarea.setAttribute("aria-label", "Votre message");
  const composerActions = element("div", "chat-composer-actions");
  const status = element("p", "chat-status", "");
  const sendButton = element("button", "button button-primary", "Envoyer");
  sendButton.type = "submit";
  const stopButton = button("Arrêter", "button button-secondary", () => controller?.abort());
  stopButton.hidden = true;
  composerActions.append(status, stopButton, sendButton);
  composer.append(documentContextPanel, textarea, composerActions);
  main.append(mainHeader, messageList, composer);
  sidebarHeader.append(element("div", "chat-sidebar-title", "Conversations"));
  sidebarHeader.append(button("+ Nouvelle", "button button-primary button-small", () => createNewConversation()));
  sidebar.append(sidebarHeader, conversationList, button("Configurer les moteurs", "button button-secondary sidebar-configure", () => openProviderSettings()), button("Gérer les gateways", "button button-secondary sidebar-configure", () => openGatewaySettings()));
  shell.append(sidebar, main);

  const topbar = element("header", "topbar");
  const brand = element("div", "brand");
  const logo = element("img", "ric-logo");
  logo.src = "./ric-logo.png";
  logo.alt = "Réseau Intelligence de la Complexité";
  logo.width = 58;
  logo.height = 62;
  const brandText = element("div", "brand-text");
  brandText.append(element("div", "brand-copy", product.identity.title), element("p", "brand-subtitle", "Laboratoire IA du RIC"));
  brand.append(logo, brandText);
  const navigation = element("nav", "topbar-navigation");
  navigation.setAttribute("aria-label", "Espaces de travail");
  if (onOpenDocuments) navigation.append(button("Mes documents", "button button-secondary", onOpenDocuments));
  if (onOpenProjects) navigation.append(button("Projets", "button button-secondary", onOpenProjects));
  if (presentationControls) navigation.append(presentationControls);
  topbar.append(brand, navigation, element("span", "platform-label", "pAIllasse · Chat IA"));
  root.replaceChildren(topbar, shell);

  function normalizeDocumentContext(value) {
    if (!value || value.type !== "document-selection" ||
        typeof value.documentId !== "string" || !value.documentId ||
        typeof value.blockId !== "string" || !value.blockId ||
        typeof value.quote !== "string" || !value.quote.trim() || value.quote.length > 20_000) return null;
    return {
      type: "document-selection",
      documentId: value.documentId,
      documentTitle: String(value.documentTitle || "Document sans titre").slice(0, 200),
      blockId: value.blockId,
      quote: value.quote
    };
  }

  function renderDocumentContext() {
    documentContextPanel.replaceChildren();
    documentContextPanel.hidden = !documentContext;
    if (!documentContext) return;
    const heading = element("strong", "", "Passage documentaire joint · " + documentContext.documentTitle);
    const quote = element("p", "chat-document-context-quote", documentContext.quote);
    const remove = button("Retirer", "button button-secondary button-small", () => {
      documentContext = null;
      renderDocumentContext();
    });
    documentContextPanel.append(heading, quote, remove);
  }

  function setStatus(message, kind = "") {
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function effectiveProfile(conversation = activeConversation) {
    if (!conversation) return profiles.find(profile => profile.id === activeProfileId) || profiles[0] || null;
    const override = conversation.inferenceOverride;
    const matched = profiles.find(item => item.id === (override?.id || activeProfileId));
    const profile = matched || profiles[0];
    if (!profile) return null;
    return matched && override?.model ? { ...profile, model: override.model } : profile;
  }

  async function refreshConversations() {
    conversations = await listConversations(database, productId, { actorId });
    conversationList.replaceChildren();
    if (!conversations.length) {
      conversationList.append(element("p", "sidebar-empty", "Aucune conversation pour le moment."));
      return;
    }
    for (const conversation of conversations) {
      const item = button(conversation.title || "Nouvelle conversation", "conversation-item" + (conversation.id === activeConversation?.id ? " is-active" : ""), () => openConversation(conversation.id));
      conversationList.append(item);
    }
  }

  function refreshProfileSelect() {
    profileSelect.replaceChildren();
    if (!profiles.length) {
      const option = element("option", "", "Aucun moteur configuré");
      option.value = "";
      profileSelect.append(option);
      profileSelect.disabled = true;
      return;
    }
    profileSelect.disabled = false;
    for (const profile of profiles) {
      const option = element("option", "", (profile.label || profile.id) + " · " + (profile.model || "Modèle à choisir"));
      option.value = profile.id;
      profileSelect.append(option);
    }
    const selected = effectiveProfile();
    activeProfileId = selected?.id || profiles[0].id;
    profileSelect.value = activeProfileId;
  }

  function effectivePromptSelection() {
    return activeConversation?.promptOverride ?? workspaceState.activePromptId ?? PRODUCT_PROMPT_OVERRIDE;
  }

  function effectivePromptId() {
    const selection = effectivePromptSelection();
    return selection === PRODUCT_PROMPT_OVERRIDE ? null : selection;
  }

  function refreshPromptSelect() {
    promptSelect.replaceChildren();
    const fallbackLabel = product.content?.systemPrompt ? "Prompt système du produit" : "Aucun prompt";
    const fallback = element("option", "", fallbackLabel);
    fallback.value = PRODUCT_PROMPT_OVERRIDE;
    promptSelect.append(fallback);
    for (const prompt of chatPrompts()) {
      const option = element("option", "", (prompt.name || prompt.id) + (prompt.kind === "builtin" ? " · produit" : " · personnel"));
      option.value = prompt.id;
      promptSelect.append(option);
    }
    const selected = effectivePromptSelection();
    promptSelect.value = selected === PRODUCT_PROMPT_OVERRIDE || chatPrompts().some(prompt => prompt.id === selected) ? selected : PRODUCT_PROMPT_OVERRIDE;
  }

  function renderMessages() {
    messageList.replaceChildren();
    if (!messages.length) {
      emptyState.replaceChildren(
        element("h2", "", "Que souhaitez-vous explorer ?"),
        element("p", "", "Choisissez un moteur, puis démarrez votre échange. Les conversations restent privées sur cet appareil.")
      );
      messageList.append(emptyState);
      return;
    }
    for (const message of messages) {
      const article = element("article", "chat-message message-" + message.role);
      article.append(element("div", "message-role", message.role === "user" ? "Vous" : message.role === "assistant" ? "Assistant" : "Outil"));
      article.append(element("div", "message-content", message.content || (message.status === "streaming" ? "…" : "")));
      const label = statusLabel(message.status);
      if (label) article.append(element("div", "message-status", label));
      messageList.append(article);
    }
    messageList.scrollTop = messageList.scrollHeight;
  }

  async function openConversation(id) {
    const conversation = await getConversation(database, productId, id);
    if (!conversation) return;
    activeConversation = conversation;
    activeProfileId = conversation.inferenceOverride?.id || profiles[0]?.id || "";
    messages = await listConversationMessages(database, productId, id, { actorId });
    title.textContent = conversation.title || "Nouvelle conversation";
    refreshProfileSelect();
    refreshPromptSelect();
    renderMessages();
    await refreshConversations();
    textarea.focus();
  }

  async function createNewConversation() {
    const selection = await getGatewayRouteSelection(database, productId, "llm-inference");
    let inferenceOverride;
    if (selection.mode === "gateway") {
      const route = await resolveGatewayRoute(database, productId, "llm-inference");
      if (route.models.length && !route.selectedModelId) {
        openGatewaySettings();
        setStatus("Choisissez un modèle dans le catalogue de la gateway.", "warning");
        return;
      }
      inferenceOverride = {
        kind: "gateway", id: route.gatewayId, gatewayId: route.gatewayId,
        machineId: route.machineId, model: route.selectedModelId || null
      };
    } else {
      const profile = profiles.find(item => item.id === activeProfileId) || profiles[0];
      if (!profile || !profile.model) {
        openProviderSettings();
        setStatus("Configurez d’abord un moteur direct ou raccordez une gateway.", "warning");
        return;
      }
      inferenceOverride = {
        kind: "provider", id: profile.id,
        engineId: profile.engineId || inferenceEngineId(machine.machineId, profile.id),
        machineId: machine.machineId, model: profile.model
      };
    }
    const conversation = await createConversationRecord(database, {
      productId, scope: "personal", visibility: "private",
      inferenceOverride,
      promptOverride: workspaceState.activePromptId
    }, { actorId, policy });
    await openConversation(conversation.id);
  }

  async function persistAssistantMessage(message, content, messageStatus, inferenceProvenance = null) {
    const updated = { ...message, content, status: messageStatus, updatedAt: now(), ...(inferenceProvenance ? { inferenceProvenance } : {}) };
    await putConversationMessage(database, productId, updated);
    const conversation = await getConversation(database, productId, message.conversationId);
    if (conversation) await putConversation(database, productId, { ...conversation, updatedAt: now() });
    messages = await listConversationMessages(database, productId, message.conversationId, { actorId });
    renderMessages();
    await refreshConversations();
  }

  composer.addEventListener("submit", async event => {
    event.preventDefault();
    const text = textarea.value.trim();
    if (!text || busy || !activeConversation) return;
    const messageContent = documentContext
      ? "Demande :\n" + text + "\n\nContexte documentaire sélectionné (« " +
        documentContext.documentTitle + " », document " + documentContext.documentId + ", bloc " +
        documentContext.blockId + ") :\n" + documentContext.quote
      : text;
    let profile = effectiveProfile();
    let gatewayRoute = null;
    let useGateway = false;
    try {
      const selection = await getGatewayRouteSelection(database, productId, "llm-inference");
      useGateway = selection.mode === "gateway";
      if (useGateway) {
        gatewayRoute = await resolveGatewayRoute(database, productId, "llm-inference");
        if (gatewayRoute.models.length && !gatewayRoute.selectedModelId) {
          openGatewaySettings();
          setStatus("Choisissez un modèle exact dans le catalogue de la gateway.", "warning");
          return;
        }
      }
    } catch (error) {
      setStatus(error?.message || "La route gateway configurée n'est pas disponible.", "error");
      return;
    }
    if (!useGateway && (!profile || !profile.model)) {
      setStatus("Choisissez un modèle direct ou raccordez une gateway.", "warning");
      openProviderSettings();
      return;
    }
    if (!useGateway && profile.credentialRef && profile.browserCredentialExposureAcknowledged !== true) {
      const accepted = typeof globalThis.confirm === "function" && globalThis.confirm(
        "Cette configuration directe rend la clé fournisseur accessible au navigateur. " +
        "Une gateway personnelle permet de garder cette clé côté serveur. Confirmez-vous cette exposition ?"
      );
      if (!accepted) {
        setStatus("Envoi annulé : la clé reste protégée. Configurez une gateway personnelle ou confirmez explicitement le mode direct.", "warning");
        return;
      }
      try {
        profile = await saveInferenceProfile(database, productId, {
          ...profile, browserCredentialExposureAcknowledged: true
        }, { defaultProfiles: product.inference?.profiles || [], machineId: machine.machineId });
        profiles = await loadInferenceProfiles(database, product, { machineId: machine.machineId });
        refreshProfileSelect();
      } catch (error) {
        setStatus(error?.message || "Impossible d’enregistrer votre confirmation de sécurité.", "error");
        return;
      }
    }
    busy = true;
    controller = new AbortController();
    sendButton.disabled = true;
    stopButton.hidden = false;
    setStatus("Envoi au fournisseur…");
    textarea.value = "";
    try {
      const userAppend = await appendConversationMessage(database, productId, {
        conversationId: activeConversation.id, role: "user", content: messageContent, createdAt: now(), status: "complete"
      }, { actorId });
      documentContext = null;
      renderDocumentContext();
      activeConversation = userAppend.conversation;
      title.textContent = activeConversation.title || "Nouvelle conversation";
      const history = await listConversationMessages(database, productId, activeConversation.id, { actorId });
      const assistant = await appendConversationMessage(database, productId, {
        conversationId: activeConversation.id, role: "assistant", content: "", createdAt: now(),
        status: "streaming", model: useGateway ? gatewayRoute.selectedModelId : profile.model,
        route: useGateway ? "gateway:" + gatewayRoute.gatewayId : profile.provider + ":" + profile.id
      }, { actorId });
      messages = history.concat(assistant.message);
      renderMessages();
      await refreshConversations();
      const credential = useGateway ? "" : await credentialForProfile(database, productId, profile);
      const requestMessages = [];
      const activePrompt = workspaceState.promptLibrary.find(prompt => prompt.id === effectivePromptId() && prompt.task !== "scoring");
      const systemPrompt = activePrompt ? activePrompt.content : product.content?.systemPrompt;
      if (systemPrompt) requestMessages.push({ role: "system", content: systemPrompt });
      for (const message of history) {
        if (["user", "assistant"].includes(message.role) && message.status === "complete") {
          requestMessages.push({ role: message.role, content: message.content });
        }
      }
      let response;
      let provenance;
      if (useGateway) {
        const dispatched = await capabilityRouter.invoke("llm-inference", {
          operation: "chat-completions",
          input: { messages: requestMessages, temperature: 0.4 },
          requestId: "chat-" + crypto.randomUUID(),
          signal: controller.signal
        });
        response = dispatched.result;
        provenance = {
          gatewayId: gatewayRoute.gatewayId, machineId: gatewayRoute.machineId,
          ownerIdentityId: gatewayRoute.ownerIdentityId,
          capabilityId: "llm-inference", grantId: gatewayRoute.grantId,
          manifestRevision: gatewayRoute.manifestRevision,
          provider: "personal-gateway", model: gatewayRoute.selectedModelId,
          task: "llm", executedAt: now()
        };
      } else {
        response = await registry.execute({
          providerId: profile.provider, task: "llm", profile,
          payload: { messages: requestMessages, temperature: 0.4 },
          credential, signal: controller.signal
        });
        provenance = {
          engineId: profile.engineId || inferenceEngineId(machine.machineId, profile.id),
          machineId: machine.machineId, profileId: profile.id, provider: profile.provider,
          model: profile.model, task: "llm", executedAt: now()
        };
      }
      await persistAssistantMessage(assistant.message, responseText(response), "complete", provenance);
      setStatus("Réponse terminée.", "success");
    } catch (error) {
      const aborted = error?.name === "AbortError" || controller?.signal.aborted;
      const assistant = [...messages].reverse().find(message => message.role === "assistant" && message.status === "streaming");
      if (assistant) await persistAssistantMessage(assistant, aborted ? "Génération interrompue." : (error?.message || "Erreur fournisseur."), aborted ? "stopped" : "error");
      setStatus(aborted ? "Génération interrompue." : (error?.message || "Erreur lors de l’appel au fournisseur."), aborted ? "" : "error");
    } finally {
      busy = false;
      controller = null;
      sendButton.disabled = false;
      stopButton.hidden = true;
      textarea.focus();
    }
  });

  profileSelect.addEventListener("change", async () => {
    activeProfileId = profileSelect.value;
    if (activeConversation) {
      const profile = profiles.find(item => item.id === activeProfileId);
      if (profile?.model) {
        activeConversation = await updateConversationInference(database, productId, activeConversation.id, {
          kind: "provider", id: profile.id, model: profile.model
        }, { actorId });
      }
    }
    setStatus("");
  });

  promptSelect.addEventListener("change", async () => {
    const promptId = promptSelect.value === PRODUCT_PROMPT_OVERRIDE ? PRODUCT_PROMPT_OVERRIDE : (promptSelect.value || null);
    if (activeConversation) {
      activeConversation = await updateConversationPrompt(database, productId, activeConversation.id, promptId, { actorId });
    } else {
      workspaceState = await saveWorkspace(database, productId, null, {
        ...workspaceState, activePromptId: promptId === PRODUCT_PROMPT_OVERRIDE ? null : promptId
      });
    }
    refreshPromptSelect();
    setStatus("");
  });

  async function openPromptSettings() {
    const dialog = element("dialog", "prompt-dialog");
    const form = element("form", "prompt-form");
    form.method = "dialog";
    form.append(element("h2", "", "Bibliothèque de prompts"));
    const chooser = element("select");
    const nameInput = element("input");
    nameInput.type = "text";
    nameInput.maxLength = 160;
    const descriptionInput = element("input");
    descriptionInput.type = "text";
    descriptionInput.maxLength = 1000;
    const contentInput = element("textarea");
    contentInput.rows = 12;
    contentInput.maxLength = 50000;
    const feedback = element("p", "dialog-feedback");
    const newButton = button("+ Nouveau prompt", "button button-secondary button-small");
    const deleteButton = button("Supprimer", "button button-danger");
    const closeButton = button("Fermer", "button button-secondary", () => dialog.close());
    const saveButton = element("button", "button button-primary", "Enregistrer le prompt");
    saveButton.type = "submit";
    const actions = element("div", "dialog-actions");
    actions.append(newButton, deleteButton, closeButton, saveButton);
    form.append(
      field("Prompt", chooser),
      field("Nom", nameInput),
      field("Description", descriptionInput),
      field("Instructions système", contentInput),
      feedback,
      actions
    );
    dialog.append(form);
    document.body.append(dialog);

    let selectedPrompt = null;
    let creating = false;

    function refreshChooser() {
      chooser.replaceChildren();
      const placeholder = element("option", "", "Sélectionner un prompt");
      placeholder.value = "";
      chooser.append(placeholder);
      for (const prompt of workspaceState.promptLibrary) {
        const option = element("option", "", (prompt.name || prompt.id) + (prompt.kind === "builtin" ? " · produit" : " · personnel"));
        option.value = prompt.id;
        chooser.append(option);
      }
    }

    function populate(id) {
      selectedPrompt = workspaceState.promptLibrary.find(prompt => prompt.id === id) || null;
      creating = !selectedPrompt;
      nameInput.value = selectedPrompt?.name || "";
      descriptionInput.value = selectedPrompt?.description || "";
      contentInput.value = selectedPrompt?.content || "";
      const editable = creating || selectedPrompt?.kind === "personal";
      nameInput.disabled = !editable;
      descriptionInput.disabled = !editable;
      contentInput.disabled = !editable;
      deleteButton.disabled = creating || selectedPrompt?.kind !== "personal";
      saveButton.disabled = !editable;
      feedback.textContent = selectedPrompt?.kind === "builtin"
        ? "Prompt fourni par le produit : lecture seule."
        : creating ? "Un prompt personnel sera ajouté à votre espace local." : "Prompt personnel modifiable.";
    }

    refreshChooser();
    const initialPromptId = effectivePromptId();
    if (initialPromptId && workspaceState.promptLibrary.some(prompt => prompt.id === initialPromptId)) {
      chooser.value = initialPromptId;
      populate(initialPromptId);
    } else {
      populate("");
    }
    chooser.addEventListener("change", () => populate(chooser.value));
    newButton.addEventListener("click", () => {
      chooser.value = "";
      populate("");
      nameInput.focus();
    });
    deleteButton.addEventListener("click", async () => {
      if (!selectedPrompt || selectedPrompt.kind !== "personal") return;
      try {
        const removedId = selectedPrompt.id;
        workspaceState = deletePrompt(workspaceState, removedId);
        workspaceState = await saveWorkspace(database, productId, null, workspaceState);
        if (activeConversation && effectivePromptId() === removedId) {
          activeConversation = await updateConversationPrompt(database, productId, activeConversation.id, null, { actorId });
        }
        refreshPromptSelect();
        refreshChooser();
        populate("");
        feedback.textContent = "Prompt supprimé.";
      } catch (error) {
        feedback.textContent = error?.message || "Suppression impossible.";
      }
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      try {
        if (creating) {
          workspaceState = createPrompt(workspaceState, nameInput.value, contentInput.value, descriptionInput.value);
          workspaceState = await saveWorkspace(database, productId, null, workspaceState);
          if (activeConversation) {
            activeConversation = await updateConversationPrompt(database, productId, activeConversation.id, workspaceState.activePromptId, { actorId });
          }
        } else if (selectedPrompt?.kind === "personal") {
          workspaceState = renamePrompt(workspaceState, selectedPrompt.id, nameInput.value);
          workspaceState = updatePromptContent(workspaceState, selectedPrompt.id, contentInput.value);
          workspaceState = await saveWorkspace(database, productId, null, workspaceState);
        } else {
          return;
        }
        refreshPromptSelect();
        dialog.close();
        setStatus("Bibliothèque de prompts enregistrée.", "success");
      } catch (error) {
        feedback.textContent = error?.message || "Enregistrement impossible.";
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    dialog.showModal();
  }

  async function openGatewaySettings() {
    const dialog = element("dialog", "provider-dialog");
    const form = element("form", "provider-form");
    form.method = "dialog";
    form.append(element("h2", "", "Gateways et capacités"));
    const feedback = element("p", "dialog-feedback");
    const requestInput = element("textarea");
    requestInput.rows = 5;
    requestInput.placeholder = "Coller ici la demande de liaison machine produite par la gateway…";
    const certificateOutput = element("textarea");
    certificateOutput.rows = 5;
    certificateOutput.readOnly = true;
    certificateOutput.placeholder = "Le certificat signé apparaîtra ici.";
    const approveButton = button("Approuver la machine", "button button-secondary");
    const copyCertificate = button("Copier le certificat", "button button-secondary");
    const endpointInput = element("input");
    endpointInput.type = "url";
    endpointInput.required = true;
    endpointInput.placeholder = "http://127.0.0.1:43821";
    const pairingInput = element("input");
    pairingInput.type = "password";
    pairingInput.autocomplete = "one-time-code";
    pairingInput.required = true;
    pairingInput.placeholder = "Code d’appairage à usage unique";
    const connectButton = button("Connecter la gateway", "button button-primary");
    const existing = element("div", "saved-profiles");
    existing.append(element("h3", "", "Gateways connues"));
    const capabilityArea = element("div", "saved-profiles");
    capabilityArea.append(element("h3", "", "Capacités annoncées"));
    const closeButton = button("Fermer", "button button-secondary", () => dialog.close());
    form.append(
      element("p", "", "1. Approbation de l’identité machine. La gateway génère une demande ; vous l’approuvez avec votre identité participante."),
      field("Demande de liaison (JSON)", requestInput),
      approveButton,
      field("Certificat signé à remettre à la gateway", certificateOutput),
      copyCertificate,
      element("p", "", "2. Appairage. Démarrez la gateway, puis saisissez son endpoint et le code à usage unique affiché dans son terminal."),
      field("Endpoint de la gateway", endpointInput),
      field("Code d’appairage", pairingInput),
      connectButton,
      feedback,
      existing,
      capabilityArea,
      closeButton
    );
    dialog.append(form);
    document.body.append(dialog);

    async function refreshKnownGateways() {
      existing.replaceChildren(element("h3", "", "Gateways connues"));
      const gateways = await listGateways(database, productId);
      if (!gateways.length) {
        existing.append(element("p", "sidebar-empty", "Aucune gateway enregistrée."));
        return;
      }
      for (const gateway of gateways) {
        const row = element("div", "saved-profile-row");
        const caps = (gateway.manifest?.capabilities || []).map(item => item.id).join(", ") || "Manifeste indisponible";
        row.append(element("span", "", gateway.name + " · " + gateway.connectionStatus + " · " + caps));
        for (const capability of gateway.manifest?.capabilities || []) {
          const selection = await getGatewayRouteSelection(database, productId, capability.id);
          const modelSelect = element("select");
          modelSelect.setAttribute("aria-label", "Modèle pour " + capability.id + " via " + gateway.name);
          for (const model of capability.models || []) {
            const option = element("option", "", model.label || model.id);
            option.value = model.id;
            modelSelect.append(option);
          }
          if (capability.models?.length) {
            const selected = selection.mode === "gateway" && selection.gatewayId === gateway.gatewayId
              ? selection.selectedModelId : capability.models[0].id;
            modelSelect.value = capability.models.some(model => model.id === selected)
              ? selected : capability.models[0].id;
            row.append(modelSelect);
          }
          const hasGrant = (gateway.grants || []).some(grant => grant.capabilityId === capability.id);
          const canRoute = hasGrant && gatewaySessions.has(gateway.gatewayId) &&
            gateway.connectionStatus === "authenticated" && gateway.trustStatus === "trusted";
          const useButton = button("Utiliser cette gateway pour " + capability.id, "button button-small button-primary", async () => {
            const selectedModelId = capability.models?.length ? modelSelect.value : null;
            await setGatewayRoute(database, productId, capability.id, {
              mode: "gateway", gatewayId: gateway.gatewayId, selectedModelId
            });
            await refreshKnownGateways();
            setStatus("Capacité " + capability.id + " routée vers " + gateway.name + ".", "success");
          });
          useButton.disabled = !canRoute;
          row.append(useButton);
          row.append(button("Passer " + capability.id + " en direct", "button button-small", async () => {
            await setGatewayRoute(database, productId, capability.id, { mode: "direct" });
            await refreshKnownGateways();
            setStatus("Route " + capability.id + " repassée explicitement en mode direct.", "success");
          }));
        }
        row.append(button("Déconnecter", "button button-small", async () => {
          const session = gatewaySessions.get(gateway.gatewayId);
          if (session) await session.revoke().catch(() => {});
          gatewaySessions.delete(gateway.gatewayId);
          const connection = gatewayConnections.get(gateway.gatewayId);
          if (connection) await connection.disconnect().catch(() => {});
          else await disconnectGateway(database, productId, gateway.gatewayId);
          gatewayConnections.delete(gateway.gatewayId);
          await refreshKnownGateways();
          setStatus("Gateway déconnectée ; les versions historiques restent disponibles.", "success");
        }));
        row.append(button("Révoquer", "button button-small button-danger", async () => {
          const session = gatewaySessions.get(gateway.gatewayId);
          if (session) await session.revoke().catch(() => {});
          gatewaySessions.delete(gateway.gatewayId);
          gatewayConnections.delete(gateway.gatewayId);
          await revokeGateway(database, productId, gateway.gatewayId);
          await refreshKnownGateways();
          setStatus("Gateway révoquée : aucune nouvelle capacité ne sera utilisée.", "success");
        }));
        existing.append(row);
      }
    }

    async function showCapabilities(connection) {
      capabilityArea.replaceChildren(element("h3", "", "Capacités annoncées"));
      for (const capability of connection.manifest.capabilities) {
        const row = element("div", "saved-profile-row");
        row.append(element("span", "", capability.id + " · contrat " + capability.contractVersion));
        let selectedModelId = null;
        if (capability.models.length) {
          const modelSelect = element("select");
          modelSelect.setAttribute("aria-label", "Modèle pour " + capability.id);
          for (const modelEntry of capability.models) {
            const option = element("option", "", modelEntry.label || modelEntry.id);
            option.value = modelEntry.id;
            modelSelect.append(option);
          }
          selectedModelId = modelSelect.value || null;
          modelSelect.addEventListener("change", () => { selectedModelId = modelSelect.value; });
          row.append(modelSelect);
        }
        row.append(button("Autoriser et router", "button button-small button-primary", async () => {
          try {
            await connection.authorizeCapability(capability.id, { selectedModelId });
            gatewaySessions.set(connection.gateway.gatewayId, connection.session);
            gatewayConnections.set(connection.gateway.gatewayId, connection);
            feedback.textContent = capability.id + " autorisée et routée vers " + connection.gateway.name + ".";
            setStatus("Capacité " + capability.id + " active via gateway.", "success");
            if (capability.id === "llm-inference" && !activeConversation) await createNewConversation();
            await refreshKnownGateways();
          } catch (error) {
            feedback.textContent = error?.message || "Autorisation de capacité impossible.";
          }
        }));
        capabilityArea.append(row);
      }
    }

    approveButton.addEventListener("click", async () => {
      try {
        const request = JSON.parse(requestInput.value);
        if (linkedIdentity && linkedIdentity.identityId !== identity.identityId) {
          throw new Error("Cette PWA est liée à une identité dont la clé privée est conservée sur la machine racine. Approuvez la gateway depuis cette machine racine.");
        }
        const signed = await approveMachineLinkRequest(identity, request);
        certificateOutput.value = JSON.stringify(signed, null, 2);
        feedback.textContent = "Demande approuvée. Transmettez le certificat JSON à la gateway, puis utilisez sa commande identity-accept.";
      } catch (error) {
        feedback.textContent = error?.message || "Demande de liaison invalide.";
      }
    });
    copyCertificate.addEventListener("click", async () => {
      if (!certificateOutput.value) return;
      try {
        await navigator.clipboard.writeText(certificateOutput.value);
        feedback.textContent = "Certificat copié.";
      } catch {
        certificateOutput.focus();
        certificateOutput.select();
        feedback.textContent = "Sélectionnez le certificat pour le copier.";
      }
    });
    connectButton.addEventListener("click", async () => {
      try {
        feedback.textContent = "Vérification cryptographique, appairage et lecture du manifeste…";
        const connection = await connectPersonalGateway(database, productId, {
          endpoint: endpointInput.value.trim(),
          pairingCode: pairingInput.value.trim()
        });
        gatewaySessions.set(connection.gateway.gatewayId, connection.session);
        gatewayConnections.set(connection.gateway.gatewayId, connection);
        pairingInput.value = "";
        feedback.textContent = "Gateway authentifiée. Aucune capacité n’est encore autorisée : choisissez explicitement les capacités à utiliser.";
        await showCapabilities(connection);
        await refreshKnownGateways();
      } catch (error) {
        feedback.textContent = error?.message || "Connexion à la gateway impossible.";
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    await refreshKnownGateways();
    dialog.showModal();
  }

  async function openProviderSettings() {
    const dialog = element("dialog", "provider-dialog");
    const form = element("form", "provider-form");
    form.method = "dialog";
    form.append(element("h2", "", "Configurer un moteur d’inférence"));
    const presets = listProviderPresets();
    const presetSelect = element("select");
    for (const preset of presets) {
      const option = element("option", "", preset.label);
      option.value = preset.id;
      presetSelect.append(option);
    }
    const baseUrl = element("input");
    baseUrl.type = "url";
    baseUrl.required = true;
    const model = element("input");
    model.type = "text";
    model.required = true;
    model.placeholder = "Identifiant exact du modèle";
    const secret = element("input");
    secret.type = "password";
    secret.autocomplete = "new-password";
    secret.placeholder = "Clé API (laissée vide pour conserver la clé existante)";
    const exposureConsent = element("input");
    exposureConsent.type = "checkbox";
    const exposureField = field("J’accepte que la clé fournisseur soit accessible au navigateur. Une gateway personnelle permet de garder cette clé côté serveur.", exposureConsent);
    exposureField.hidden = true;
    const labelInput = element("input");
    labelInput.type = "text";
    labelInput.placeholder = "Nom de ce profil";
    const catalog = element("select");
    catalog.hidden = true;
    const capabilitySummary = element("p", "capability-summary");
    const feedback = element("p", "dialog-feedback");
    const discover = button("Découvrir les modèles", "button button-secondary");
    const save = element("button", "button button-primary", "Enregistrer le moteur");
    save.type = "submit";
    const cancel = button("Fermer", "button button-secondary", () => dialog.close());
    const profileRows = element("div", "saved-profiles");
    profileRows.append(element("h3", "", "Moteurs enregistrés"));
    for (const profile of profiles) {
      const row = element("div", "saved-profile-row");
      row.append(element("span", "", (profile.label || profile.id) + " — " + profile.model));
      row.append(button("Utiliser", "button button-small", async () => {
        activeProfileId = profile.id;
        if (activeConversation) activeConversation = await updateConversationInference(database, productId, activeConversation.id, {
          kind: "provider", id: profile.id, model: profile.model
        }, { actorId });
        refreshProfileSelect();
        dialog.close();
      }));
      row.append(button("Supprimer", "button button-small button-danger", async () => {
        await removeInferenceProfile(database, productId, profile.id, { defaultProfiles: product.inference?.profiles || [], machineId: machine.machineId });
        profiles = await loadInferenceProfiles(database, product, { machineId: machine.machineId });
        refreshProfileSelect();
        dialog.close();
        openProviderSettings();
      }));
      if (profile.credentialRef && profile.browserCredentialExposureAcknowledged) {
        row.append(button("Révoquer consentement navigateur", "button button-small", async () => {
          await revokeInferenceProfileBrowserCredentialConsent(database, productId, profile.id, {
            defaultProfiles: product.inference?.profiles || [], machineId: machine.machineId
          });
          profiles = await loadInferenceProfiles(database, product, { machineId: machine.machineId });
          refreshProfileSelect();
          dialog.close();
          openProviderSettings();
          setStatus("Consentement d’exposition navigateur révoqué.", "success");
        }));
      }
      profileRows.append(row);
    }
    const controls = element("div", "dialog-actions");
    controls.append(cancel, save);
    form.append(
      field("Fournisseur", presetSelect),
      field("Nom du profil", labelInput),
      field("Adresse de l’API", baseUrl),
      field("Clé API", secret),
      exposureField,
      field("Modèle", model),
      discover,
      field("Catalogue découvert", catalog),
      capabilitySummary,
      feedback,
      profileRows,
      controls
    );
    dialog.append(form);
    document.body.append(dialog);

    let discovered = [];
    function applyPreset() {
      const preset = getProviderPreset(presetSelect.value);
      if (!preset) return;
      baseUrl.value = preset.baseUrl;
      secret.required = preset.requiresApiKey;
      secret.value = "";
      exposureField.hidden = !preset.requiresApiKey;
      exposureConsent.checked = false;
      labelInput.value = preset.name;
      model.value = "";
      catalog.hidden = true;
      capabilitySummary.textContent = preset.local
        ? "Service local : HTTP est accepté uniquement sur localhost."
        : "Service distant : HTTPS est obligatoire.";
    }
    presetSelect.addEventListener("change", applyPreset);
    applyPreset();

    discover.addEventListener("click", async () => {
      const preset = getProviderPreset(presetSelect.value);
      if (!preset) return;
      if (preset.requiresApiKey && !exposureConsent.checked) {
        feedback.textContent = "Confirmez explicitement l’exposition de la clé au navigateur, ou utilisez une gateway personnelle.";
        return;
      }
      if (preset.requiresApiKey && !secret.value.trim()) {
        feedback.textContent = "Une clé API est requise pour découvrir les modèles de ce fournisseur.";
        return;
      }
      const providerId = providerIdForPreset(preset);
      const profile = { id: "discovery", task: "llm", provider: providerId, baseUrl: baseUrl.value, model: model.value };
      try {
        feedback.textContent = "Interrogation du catalogue…";
        const models = await registry.discover({ providerId, task: "llm", profile, credential: secret.value.trim() });
        discovered = models;
        catalog.replaceChildren();
        for (const item of models) {
          const option = element("option", "", item.name + " (" + item.id + ")");
          option.value = item.id;
          catalog.append(option);
        }
        catalog.hidden = models.length === 0;
        if (models.length) {
          model.value = models[0].id;
          const capabilities = assessCatalogCapabilities(models[0]);
          capabilitySummary.textContent = ["chat", "tools", "vision", "streaming"].map(key =>
            key + ": " + capabilities[key].status
          ).join(" · ");
        } else {
          feedback.textContent = "Aucun modèle n’a été retourné par ce fournisseur.";
        }
        if (models.length) feedback.textContent = models.length + " modèle(s) découvert(s).";
      } catch (error) {
        feedback.textContent = error?.message || "Échec de la découverte.";
      }
    });
    catalog.addEventListener("change", () => {
      model.value = catalog.value;
      const selected = discovered.find(item => item.id === catalog.value);
      if (selected) {
        const capabilities = assessCatalogCapabilities(selected);
        capabilitySummary.textContent = ["chat", "tools", "vision", "streaming"].map(key =>
          key + ": " + capabilities[key].status
        ).join(" · ");
      }
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const preset = getProviderPreset(presetSelect.value);
      if (!preset) return;
      const providerId = providerIdForPreset(preset);
      if (preset.requiresApiKey && !secret.value.trim()) {
        feedback.textContent = "Une clé API est requise pour ce fournisseur.";
        return;
      }
      if (preset.requiresApiKey && !exposureConsent.checked) {
        feedback.textContent = "Confirmez explicitement l’exposition de la clé au navigateur, ou utilisez une gateway personnelle.";
        return;
      }
      try {
        const id = preset.id + "-" + crypto.randomUUID().slice(0, 8);
        const saved = await saveInferenceProfile(database, productId, {
          id, label: labelInput.value.trim() || preset.name,
          task: "llm", provider: providerId, presetId: preset.id,
          baseUrl: baseUrl.value, model: model.value.trim(), credentialRef: null,
          browserCredentialExposureAcknowledged: preset.requiresApiKey ? exposureConsent.checked : false
        }, { secret: preset.requiresApiKey ? secret.value.trim() : "", defaultProfiles: product.inference?.profiles || [], machineId: machine.machineId });
        profiles = await loadInferenceProfiles(database, product, { machineId: machine.machineId });
        activeProfileId = saved.id;
        refreshProfileSelect();
        if (activeConversation) activeConversation = await updateConversationInference(database, productId, activeConversation.id, {
          kind: "provider", id: saved.id, engineId: saved.engineId || inferenceEngineId(machine.machineId, saved.id), machineId: machine.machineId, model: saved.model
        }, { actorId });
        dialog.close();
        setStatus("Moteur enregistré.", "success");
      } catch (error) {
        feedback.textContent = error?.message || "Impossible d’enregistrer ce moteur.";
      }
    });
    dialog.addEventListener("close", () => dialog.remove());
    dialog.showModal();
  }

  renderDocumentContext();
  refreshProfileSelect();
  refreshPromptSelect();
  await refreshConversations();
  if (conversations.length) await openConversation(conversations[0].id);
  else if (profiles.length) await createNewConversation();
  else {
    renderMessages();
    setStatus("Configurez un premier moteur pour commencer.", "warning");
  }
  return { database, identity, registry };
}
