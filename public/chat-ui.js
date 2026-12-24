import { get } from "./src/storage/indexeddb.js";
import { loadCredential } from "./src/security/credential-vault.js";
import { createInferenceConfiguration, resolveConfiguredInferenceTask } from "./src/inference/configuration.js";
import { streamChatCompletionMessage } from "./src/inference.js";
import {
  createConversationRecord, listConversations, appendConversationMessage, listConversationMessages, updateConversationInference
} from "./src/chat/conversations.js";

const byId = id => document.getElementById(id);

export async function mountChatUI({ productConfig, database, storageAvailable }) {
  const productId = productConfig.storage.productId;
  const policy = productConfig.conversationPolicy;
  const taskId = policy.taskId;
  const actorId = "local-profile:" + productId;
  const personalAllowed = policy.allowedScopes.includes("personal") &&
    policy.allowedVisibilities.personal?.includes("private");
  const writable = storageAvailable && !!database;
  let conversations = [];
  let selectedConversation = null;
  let messages = [];
  let busy = false;
  let abortController = null;
  let systemPromptPromise = null;

  const setStatus = (message, error = false) => {
    byId("chat-status").textContent = message;
    byId("chat-status").classList.toggle("error", error);
  };

  function setBusy(value) {
    busy = value;
    byId("chat-send").disabled = value || !writable || !personalAllowed;
    byId("chat-new").disabled = value || !writable || !personalAllowed;
    byId("chat-input").disabled = value || !writable || !personalAllowed;
    byId("chat-stop").hidden = !value;
    byId("chat-route-select").disabled = value || !selectedConversation || !writable;
  }

  function renderConversationList() {
    const list = byId("chat-conversation-list");
    list.replaceChildren();
    if (!conversations.length) {
      const empty = document.createElement("p");
      empty.className = "chat-empty";
      empty.textContent = "Aucune conversation enregistrée.";
      list.append(empty);
      return;
    }
    for (const conversation of conversations) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-conversation-item";
      button.textContent = conversation.title || "Nouvelle conversation";
      button.setAttribute("aria-current", conversation.id === selectedConversation?.id ? "true" : "false");
      button.addEventListener("click", () => openConversation(conversation.id));
      list.append(button);
    }
  }

  function renderMessages() {
    const container = byId("chat-messages");
    container.replaceChildren();
    if (!messages.length) {
      const empty = document.createElement("p");
      empty.className = "chat-empty";
      empty.textContent = "Envoyez un premier message pour commencer.";
      container.append(empty);
    }
    for (const message of messages) {
      const article = document.createElement("article");
      article.className = "chat-message chat-message-" + message.role;
      const label = document.createElement("span");
      label.className = "chat-message-role";
      label.textContent = message.role === "user" ? "Vous" : message.role === "assistant" ? "Assistant" : "Outil";
      const content = document.createElement("div");
      content.className = "chat-message-content";
      content.textContent = message.content;
      article.append(label, content);
      if (message.status === "error" || message.status === "stopped") {
        const status = document.createElement("small");
        status.className = "chat-message-status";
        status.textContent = message.status === "error" ? "Erreur" : "Interrompu";
        article.append(status);
      }
      container.append(article);
    }
    container.scrollTop = container.scrollHeight;
  }

  async function refreshConversations() {
    conversations = writable ? await listConversations(database, { actorId }) : [];
    renderConversationList();
  }

  async function openConversation(id) {
    const conversation = conversations.find(item => item.id === id);
    if (!conversation) return;
    selectedConversation = conversation;
    messages = await listConversationMessages(database, id, { actorId });
    byId("chat-conversation-title").textContent = conversation.title || "Nouvelle conversation";
    renderConversationList();
    renderMessages();
    await renderRouteOptions();
    setStatus("Conversation chargée.");
  }

  async function createNewConversation() {
    if (!personalAllowed) throw new Error("La politique de ce produit n'autorise pas les conversations personnelles.");
    const conversation = await createConversationRecord(database, {
      productId, scope: "personal", visibility: "private"
    }, { actorId, policy });
    conversations.unshift(conversation);
    selectedConversation = conversation;
    messages = [];
    byId("chat-conversation-title").textContent = "Nouvelle conversation";
    byId("chat-route-label").textContent = "Route à résoudre au premier message";
    renderConversationList();
    renderMessages();
    await renderRouteOptions();
    setStatus("Nouvelle conversation personnelle prête.");
    byId("chat-input").focus();
    return conversation;
  }

  async function loadInferenceConfig() {
    const saved = await get(database, "settings", "inference-config:" + productId);
    return createInferenceConfiguration(saved?.value || {});
  }

  async function renderRouteOptions() {
    const select = byId("chat-route-select");
    const config = await loadInferenceConfig();
    select.replaceChildren();
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = config.routes[taskId]
      ? "Route du produit (" + config.routes[taskId].kind + ")"
      : "Route du produit (non configurée)";
    select.append(defaultOption);
    for (const provider of config.providers) {
      if (!provider.enabledTasks?.includes(taskId) || !provider.models?.[taskId]) continue;
      const override = { kind: "provider", id: provider.id, model: provider.models[taskId] };
      const option = document.createElement("option");
      option.value = JSON.stringify(override);
      option.textContent = provider.name + " · " + provider.models[taskId];
      select.append(option);
    }
    for (const gateway of config.gateways) {
      if (!gateway.enabledTasks?.includes(taskId) || !gateway.models?.[taskId]) continue;
      const override = { kind: "gateway", id: gateway.id, model: gateway.models[taskId] };
      const option = document.createElement("option");
      option.value = JSON.stringify(override);
      option.textContent = gateway.name + " · " + gateway.models[taskId];
      select.append(option);
    }
    const current = selectedConversation?.inferenceOverride;
    const value = current ? JSON.stringify(current) : "";
    if (current && !Array.from(select.options).some(option => option.value === value)) {
      const missing = document.createElement("option");
      missing.value = value;
      missing.textContent = "Route enregistrée indisponible · " + current.id + " / " + current.model;
      missing.disabled = true;
      select.append(missing);
    }
    select.value = value;
    select.disabled = !selectedConversation || !writable || busy;
  }

  async function resolveRoute() {
    const config = await loadInferenceConfig();
    const override = selectedConversation?.inferenceOverride;
    if (override) {
      if (override.kind === "provider") {
        const provider = config.providers.find(item => item.id === override.id);
        if (!provider || !provider.enabledTasks?.includes(taskId)) {
          throw new Error("Le fournisseur enregistré sur cette conversation n'est plus disponible pour la tâche.");
        }
        provider.models[taskId] = override.model;
        config.routes[taskId] = { kind: "provider", providerId: provider.id };
      } else {
        const gateway = config.gateways.find(item => item.id === override.id);
        if (!gateway || !gateway.enabledTasks?.includes(taskId)) {
          throw new Error("La Gateway enregistrée sur cette conversation n'est plus disponible pour la tâche.");
        }
        gateway.models[taskId] = override.model;
        config.routes[taskId] = { kind: "gateway", gatewayId: gateway.id };
      }
    }
    const credentials = {};
    for (const provider of config.providers) {
      const credentialId = provider.credentialId || provider.id;
      credentials[credentialId] = await loadCredential(database, credentialId) || "";
    }
    return resolveConfiguredInferenceTask({ config, tasks: productConfig.inference?.tasks || [], taskId, credentials });
  }

  function loadSystemPrompt() {
    if (!systemPromptPromise) {
      systemPromptPromise = (async () => {
        const prompt = productConfig.prompts?.find(item => item.kind === "system");
        if (!prompt?.resource) return "";
        const url = new URL("./" + prompt.resource, import.meta.url);
        const response = await fetch(url);
        if (!response.ok) throw new Error("Impossible de charger le prompt système du produit.");
        return response.text();
      })();
    }
    return systemPromptPromise;
  }

  async function sendMessage() {
    const content = byId("chat-input").value.trim();
    if (!content || busy || !writable || !personalAllowed) return;
    try {
      if (!selectedConversation) await createNewConversation();
      const savedUser = await appendConversationMessage(database, {
        conversationId: selectedConversation.id, role: "user", content, taskId
      }, { actorId });
      messages.push(savedUser.message);
      selectedConversation = savedUser.conversation;
      byId("chat-input").value = "";
      byId("chat-conversation-title").textContent = selectedConversation.title || "Nouvelle conversation";
      renderMessages();
      await refreshConversations();

      const route = await resolveRoute();
      const systemPrompt = await loadSystemPrompt();
      byId("chat-route-label").textContent = route.model + " · " +
        (route.providerId ? "Fournisseur " + route.providerId : "Gateway " + route.gatewayId);
      const history = messages
        .filter(message => ["user", "assistant"].includes(message.role) && ["complete", "stopped"].includes(message.status))
        .map(message => ({ role: message.role, content: message.content }));
      const requestMessages = systemPrompt ? [{ role: "system", content: systemPrompt }, ...history] : history;
      const controller = new AbortController();
      abortController = controller;
      setBusy(true);
      const assistant = document.createElement("article");
      assistant.className = "chat-message chat-message-assistant is-streaming";
      const label = document.createElement("span");
      label.className = "chat-message-role";
      label.textContent = "Assistant";
      const output = document.createElement("div");
      output.className = "chat-message-content";
      assistant.append(label, output);
      byId("chat-messages").append(assistant);
      let partial = "";
      try {
        const result = await streamChatCompletionMessage({
          ...route, messages: requestMessages, signal: controller.signal, max_tokens: 2048,
          onDelta: chunk => {
            partial += chunk;
            output.textContent = partial;
            byId("chat-messages").scrollTop = byId("chat-messages").scrollHeight;
          }
        });
        partial = result.content || partial;
        if (!partial.trim()) throw new Error("Le modèle n'a renvoyé aucun texte.");
        const savedAssistant = await appendConversationMessage(database, {
          conversationId: selectedConversation.id, role: "assistant", content: partial,
          taskId, model: route.model,
          route: route.providerId ? "provider:" + route.providerId : "gateway:" + route.gatewayId
        }, { actorId });
        messages.push(savedAssistant.message);
        selectedConversation = savedAssistant.conversation;
        setStatus("Réponse terminée.");
      } catch (error) {
        if (controller.signal.aborted) {
          if (partial.trim()) {
            const stopped = await appendConversationMessage(database, {
              conversationId: selectedConversation.id, role: "assistant", content: partial,
              taskId, model: route.model, status: "stopped"
            }, { actorId });
            messages.push(stopped.message);
            selectedConversation = stopped.conversation;
          }
          setStatus("Génération interrompue.");
        } else {
          const failed = await appendConversationMessage(database, {
            conversationId: selectedConversation.id, role: "assistant",
            content: "Erreur : " + error.message, taskId, model: route.model, status: "error"
          }, { actorId });
          messages.push(failed.message);
          selectedConversation = failed.conversation;
          setStatus(error.message, true);
        }
      } finally {
        abortController = null;
        setBusy(false);
        renderMessages();
        await refreshConversations();
      }
    } catch (error) {
      setStatus(error.message, true);
      setBusy(false);
    }
  }

  byId("chat-new").addEventListener("click", () => createNewConversation().catch(error => setStatus(error.message, true)));
  byId("chat-composer").addEventListener("submit", event => { event.preventDefault(); sendMessage(); });
  byId("chat-input").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      byId("chat-composer").requestSubmit();
    }
  });
  byId("chat-stop").addEventListener("click", () => abortController?.abort());
  byId("chat-route-select").addEventListener("change", async event => {
    if (!selectedConversation) return;
    try {
      const override = event.target.value ? JSON.parse(event.target.value) : null;
      selectedConversation = await updateConversationInference(database, selectedConversation.id, override, { actorId });
      await refreshConversations();
      await renderRouteOptions();
      setStatus(override ? "Moteur et modèle enregistrés pour cette conversation." : "Route par défaut du produit rétablie.");
    } catch (error) {
      setStatus(error.message, true);
      await renderRouteOptions();
    }
  });
  byId("chat-open-inference").addEventListener("click", () => byId("inference-nav").click());

  if (!writable) {
    setStatus("Le stockage local est indisponible : les conversations sont en lecture seule.", true);
  } else if (!personalAllowed) {
    setStatus("Cette interface ne gère pas encore la portée autorisée par la politique de ce produit. Aucune conversation n'est créée.", true);
  } else {
    await refreshConversations();
    if (conversations.length) await openConversation(conversations[0].id);
    else setStatus("Prêt. Les conversations de cet environnement sont personnelles et locales.");
    if (policy.allowedScopes.includes("project")) {
      setStatus("Les conversations personnelles sont disponibles. Les fils de projet attendent le raccordement du client de collaboration.");
    }
  }
  setBusy(false);
}
