import { get, put } from "./src/storage/indexeddb.js";
import { saveCredential, loadCredential, deleteCredential } from "./src/security/credential-vault.js";
import { fetchModelCatalog, probeToolCalling } from "./src/inference.js";
import { listProviderPresets, getProviderPreset } from "./src/inference/provider-presets.js";
import {
  createInferenceConfiguration, validateInferenceConfiguration, assignTaskRoute
} from "./src/inference/configuration.js";

const byId = id => document.getElementById(id);
const slug = value => String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 60) || "provider";

export async function mountInferenceUI({ productConfig, database, storageAvailable }) {
  const productId = productConfig.storage.productId;
  const tasks = productConfig.inference?.tasks || [];
  const storageKey = "inference-config:" + productId;
  let config = createInferenceConfiguration();
  let writable = storageAvailable && !!database;
  const modelCatalogs = new Map();
  const toolProbeResults = new Map();

  const setStatus = (message, error = false) => {
    byId("inference-status").textContent = message;
    byId("inference-status").classList.toggle("error", error);
  };

  const persist = async (candidate = config) => {
    if (!writable) throw new Error("Le stockage local est indisponible : la configuration est en lecture seule.");
    const validation = validateInferenceConfiguration(candidate, tasks);
    if (!validation.valid) throw new Error(validation.errors.join(" "));
    await put(database, "settings", {
      id: storageKey, productId, value: candidate, updatedAt: new Date().toISOString()
    });
  };

  const makeTaskCheckboxes = (containerId) => {
    const container = byId(containerId);
    container.replaceChildren();
    for (const task of tasks) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = task.id;
      input.dataset.taskId = task.id;
      const text = document.createElement("span");
      text.textContent = task.label || task.id;
      label.append(input, text);
      container.append(label);
    }
  };

  const selectedTasks = containerId => [...byId(containerId).querySelectorAll("input:checked")].map(input => input.value);

  function routeOptions(taskId) {
    const options = [];
    for (const provider of config.providers) {
      const model = provider.models?.[taskId];
      if (provider.enabledTasks.includes(taskId) && model) {
        options.push({ value: "provider:" + provider.id, label: `Fournisseur — ${provider.name} · ${model}` });
      }
    }
    for (const gateway of config.gateways) {
      const model = gateway.models?.[taskId];
      if (gateway.enabledTasks.includes(taskId) && model) {
        options.push({ value: "gateway:" + gateway.id, label: `Gateway — ${gateway.name} · ${model}` });
      }
    }
    return options;
  }

  function renderRoutes() {
    const container = byId("task-routes");
    container.replaceChildren();
    for (const task of tasks) {
      const row = document.createElement("div");
      row.className = "task-route-row";
      const label = document.createElement("label");
      label.textContent = task.label || task.id;
      const select = document.createElement("select");
      select.id = "route-" + task.id;
      label.htmlFor = select.id;
      select.dataset.taskId = task.id;
      const empty = document.createElement("option");
      empty.value = "";
      empty.textContent = "Non configuré";
      select.append(empty);
      for (const optionData of routeOptions(task.id)) {
        const option = document.createElement("option");
        option.value = optionData.value;
        option.textContent = optionData.label;
        select.append(option);
      }
      const route = config.routes[task.id];
      select.value = route ? route.kind + ":" + (route.providerId || route.gatewayId) : "";
      select.disabled = !writable;
      select.addEventListener("change", async () => {
        try {
          let next;
          if (!select.value) {
            next = createInferenceConfiguration(config);
            delete next.routes[task.id];
          } else {
            const [kind, id] = select.value.split(":", 2);
            next = assignTaskRoute(config, task.id,
              kind === "provider" ? { kind, providerId: id } : { kind, gatewayId: id }, tasks);
          }
          await persist(next);
          config = next;
          renderRoutes();
          setStatus("Route enregistrée pour « " + (task.label || task.id) + " ».");
        } catch (error) { setStatus(error.message, true); renderRoutes(); }
      });
      row.append(label, select);
      container.append(row);
    }
  }

  function updateTaskModel(kind, id, taskId, model) {
    const next = createInferenceConfiguration(config);
    const collection = kind === "provider" ? next.providers : next.gateways;
    const item = collection.find(entry => entry.id === id);
    if (!item) throw new Error("Configuration introuvable.");
    if (model.trim()) item.models[taskId] = model.trim();
    else delete item.models[taskId];
    const route = next.routes[taskId];
    if (route && ((kind === "provider" && route.kind === "provider" && route.providerId === id) ||
        (kind === "gateway" && route.kind === "gateway" && route.gatewayId === id)) && !model.trim()) {
      delete next.routes[taskId];
    }
    return next;
  }

  async function discoverModels({ kind, id, taskId, input, datalist, status }) {
    try {
      const item = (kind === "provider" ? config.providers : config.gateways).find(entry => entry.id === id);
      if (!item) throw new Error("Configuration introuvable.");
      const apiKey = kind === "provider" ? (await loadCredential(database, item.credentialId || item.id) || "") : "";
      const models = await fetchModelCatalog({
        baseUrl: kind === "provider" ? item.baseUrl : item.url,
        apiKey,
        protocol: kind === "provider" ? item.protocol : "openai-compatible",
        credentials: kind === "gateway" ? "include" : "omit"
      });
      if (kind === "provider") modelCatalogs.set(id, new Map(models.map(model => [model.id, model])));
      datalist.replaceChildren();
      for (const model of models) {
        const option = document.createElement("option");
        option.value = model.id;
        option.label = model.name;
        datalist.append(option);
      }
      setStatus(models.length
        ? `${models.length} modèles découverts pour ${taskId}. Vous pouvez en sélectionner un ou saisir un identifiant manuellement.`
        : `Aucun modèle listé pour ${taskId} ; saisissez l'identifiant manuellement.`);
      input.focus();
    } catch (error) { setStatus(error.message, true); }
  }

  function renderModelCapabilities(container, providerId, modelId) {
    container.replaceChildren();
    const model = modelCatalogs.get(providerId)?.get(modelId);
    const overrides = toolProbeResults.get(providerId + ":" + modelId);
    const capabilities = { ...(model?.capabilities || {}) };
    if (overrides) capabilities.tools = overrides;
    const labels = { chat: "Dialogue", tools: "Appel d'outils", vision: "Vision", streaming: "Streaming", transcription: "Transcription", embeddings: "Embeddings" };
    const list = document.createElement("ul");
    list.className = "model-capability-list";
    for (const [id, label] of Object.entries(labels)) {
      const assessment = capabilities[id] || { status: "unknown", source: "none" };
      const item = document.createElement("li");
      item.dataset.capability = id;
      item.dataset.state = assessment.status;
      item.dataset.source = assessment.source || "none";
      const state = assessment.status === "supported" ? "Confirmé" : assessment.status === "unsupported" ? "Non pris en charge" : "Inconnu";
      const source = assessment.source === "probe" ? " · test explicite" : assessment.source === "catalog" ? " · catalogue" : "";
      item.textContent = label + " : " + state + source;
      list.append(item);
    }
    container.append(list);
    if (typeof model?.context === "number") {
      const context = document.createElement("p");
      context.className = "provider-meta";
      context.textContent = "Fenêtre de contexte annoncée : " + model.context.toLocaleString("fr-FR") + " tokens.";
      container.append(context);
    }
    if (!model && !overrides) {
      const note = document.createElement("p");
      note.className = "provider-meta";
      note.textContent = "Aucune métadonnée de catalogue pour ce modèle. Les capacités restent inconnues.";
      container.append(note);
    }
  }

  function renderProviderCards() {
    const container = byId("provider-list");
    container.replaceChildren();
    if (!config.providers.length) {
      const empty = document.createElement("p");
      empty.textContent = "Aucun fournisseur direct configuré.";
      container.append(empty);
    }
    for (const provider of config.providers) {
      const card = document.createElement("article");
      card.className = "provider-card";
      const title = document.createElement("h3");
      title.textContent = provider.name;
      const meta = document.createElement("p");
      meta.className = "provider-meta";
      meta.textContent = provider.baseUrl + " · " + provider.protocol;
      card.append(title, meta);
      const catalogTest = document.createElement("button");
      catalogTest.type = "button";
      catalogTest.textContent = "Tester l'accès au catalogue";
      catalogTest.disabled = !writable;
      catalogTest.addEventListener("click", async () => {
        try {
          const apiKey = await loadCredential(database, provider.credentialId || provider.id) || "";
          const models = await fetchModelCatalog({ baseUrl: provider.baseUrl, apiKey, protocol: provider.protocol, credentials: "omit" });
          setStatus(models.length
            ? "Accès au catalogue confirmé pour " + provider.name + " : " + models.length + " modèle(s) listé(s)."
            : "L'endpoint de " + provider.name + " répond, mais ne publie aucun modèle dans son catalogue.");
        } catch (error) { setStatus("Échec de l'accès au catalogue de " + provider.name + " : " + error.message, true); }
      });
      card.append(catalogTest);
      const modelGrid = document.createElement("div");
      modelGrid.className = "provider-model-grid";
      for (const taskId of provider.enabledTasks) {
        const task = tasks.find(item => item.id === taskId);
        if (!task) continue;
        const row = document.createElement("div");
        row.className = "provider-model-row";
        const label = document.createElement("label");
        label.textContent = (task.label || task.id) + " — modèle";
        const input = document.createElement("input");
        input.id = "model-" + provider.id + "-" + taskId;
        label.htmlFor = input.id;
        input.type = "text";
        input.value = provider.models[taskId] || "";
        input.placeholder = "Identifiant exact du modèle";
        input.disabled = !writable;
        const listId = "models-" + provider.id + "-" + taskId;
        input.setAttribute("list", listId);
        const datalist = document.createElement("datalist");
        datalist.id = listId;
        const discover = document.createElement("button");
        discover.type = "button";
        discover.textContent = "Découvrir";
        discover.setAttribute("aria-label", "Découvrir les modèles pour " + (task.label || task.id) + " sur " + provider.name);
        discover.disabled = !writable;
        discover.addEventListener("click", () => discoverModels({
          kind: "provider", id: provider.id, taskId, input, datalist
        }));
        input.addEventListener("change", async () => {
          try {
            const next = updateTaskModel("provider", provider.id, taskId, input.value);
            await persist(next);
            config = next;
            renderRoutes();
            renderModelCapabilities(capabilityPanel, provider.id, input.value.trim());
            setStatus("Modèle enregistré.");
          } catch (error) { setStatus(error.message, true); }
        });
        const capabilityPanel = document.createElement("div");
        capabilityPanel.className = "model-capability-panel";
        renderModelCapabilities(capabilityPanel, provider.id, input.value.trim());
        const toolProbe = document.createElement("button");
        toolProbe.type = "button";
        toolProbe.textContent = "Tester l'appel d'outil";
        toolProbe.disabled = !writable || !input.value.trim();
        toolProbe.addEventListener("click", async () => {
          const modelId = input.value.trim();
          if (!modelId || !window.confirm("Ce test envoie une courte requête au modèle et peut consommer quelques tokens. Continuer ?")) return;
          try {
            const apiKey = await loadCredential(database, provider.credentialId || provider.id) || "";
            const result = await probeToolCalling({ baseUrl: provider.baseUrl, model: modelId, apiKey, protocol: provider.protocol, credentials: "omit" });
            toolProbeResults.set(provider.id + ":" + modelId, result);
            renderModelCapabilities(capabilityPanel, provider.id, modelId);
            setStatus(result.status === "supported" ? "Appel d'outil confirmé pour " + modelId + "."
              : "La requête a été acceptée sans appel d'outil ; capacité laissée inconnue.");
          } catch (error) { setStatus("Test des outils impossible : " + error.message, true); }
        });
        input.addEventListener("input", () => {
          toolProbe.disabled = !writable || !input.value.trim();
          renderModelCapabilities(capabilityPanel, provider.id, input.value.trim());
        });
        row.append(label, input, discover);
        modelGrid.append(row, datalist, capabilityPanel, toolProbe);
      }
      card.append(modelGrid);

      const keyRow = document.createElement("div");
      keyRow.className = "provider-actions";
      const keyInput = document.createElement("input");
      keyInput.type = "password";
      keyInput.autocomplete = "new-password";
      keyInput.placeholder = "Remplacer la clé API";
      keyInput.setAttribute("aria-label", "Nouvelle clé API pour " + provider.name);
      keyInput.disabled = !writable;
      const saveKey = document.createElement("button");
      saveKey.type = "button";
      saveKey.textContent = "Enregistrer la clé";
      saveKey.disabled = !writable;
      saveKey.addEventListener("click", async () => {
        if (!keyInput.value) { setStatus("Saisissez une clé avant de l'enregistrer.", true); return; }
        try {
          await saveCredential(database, provider.credentialId || provider.id, keyInput.value);
          keyInput.value = "";
          setStatus("Clé enregistrée dans le coffre chiffré.");
        } catch (error) { setStatus(error.message, true); }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger-button";
      remove.textContent = "Retirer";
      remove.setAttribute("aria-label", "Retirer le fournisseur " + provider.name);
      remove.disabled = !writable;
      remove.addEventListener("click", async () => {
        if (!window.confirm("Retirer ce fournisseur et ses routes associées ?")) return;
        try {
          const next = createInferenceConfiguration(config);
          next.providers = next.providers.filter(item => item.id !== provider.id);
          for (const [taskId, route] of Object.entries(next.routes)) {
            if (route.kind === "provider" && route.providerId === provider.id) delete next.routes[taskId];
          }
          await persist(next);
          config = next;
          await deleteCredential(database, provider.credentialId || provider.id);
          render();
          setStatus("Fournisseur retiré.");
        } catch (error) { setStatus(error.message, true); }
      });
      keyRow.append(keyInput, saveKey, remove);
      card.append(keyRow);
      container.append(card);
    }
  }

  function renderGatewayCards() {
    const container = byId("gateway-list");
    container.replaceChildren();
    if (!config.gateways.length) {
      const empty = document.createElement("p");
      empty.textContent = "Aucune Gateway configurée.";
      container.append(empty);
    }
    for (const gateway of config.gateways) {
      const card = document.createElement("article");
      card.className = "provider-card";
      const title = document.createElement("h3");
      title.textContent = gateway.name;
      const meta = document.createElement("p");
      meta.className = "provider-meta";
      meta.textContent = gateway.url;
      card.append(title, meta);
      const modelGrid = document.createElement("div");
      modelGrid.className = "provider-model-grid";
      for (const taskId of gateway.enabledTasks) {
        const task = tasks.find(item => item.id === taskId);
        if (!task) continue;
        const row = document.createElement("div");
        row.className = "provider-model-row";
        const label = document.createElement("label");
        label.textContent = (task.label || task.id) + " — modèle";
        const input = document.createElement("input");
        input.id = "gateway-model-" + gateway.id + "-" + taskId;
        label.htmlFor = input.id;
        input.type = "text";
        input.value = gateway.models[taskId] || "";
        input.placeholder = "Identifiant exact du modèle";
        input.disabled = !writable;
        const listId = "gateway-models-" + gateway.id + "-" + taskId;
        input.setAttribute("list", listId);
        const datalist = document.createElement("datalist");
        datalist.id = listId;
        const discover = document.createElement("button");
        discover.type = "button";
        discover.textContent = "Découvrir";
        discover.setAttribute("aria-label", "Découvrir les modèles pour " + (task.label || task.id) + " sur " + gateway.name);
        discover.disabled = !writable;
        discover.addEventListener("click", () => discoverModels({
          kind: "gateway", id: gateway.id, taskId, input, datalist
        }));
        input.addEventListener("change", async () => {
          try {
            const next = updateTaskModel("gateway", gateway.id, taskId, input.value);
            await persist(next);
            config = next;
            renderRoutes();
            setStatus("Modèle de Gateway enregistré.");
          } catch (error) { setStatus(error.message, true); }
        });
        row.append(label, input, discover);
        modelGrid.append(row, datalist);
      }
      card.append(modelGrid);
      const actions = document.createElement("div");
      actions.className = "provider-actions";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger-button";
      remove.textContent = "Retirer";
      remove.setAttribute("aria-label", "Retirer la Gateway " + gateway.name);
      remove.disabled = !writable;
      remove.addEventListener("click", async () => {
        if (!window.confirm("Retirer cette Gateway et ses routes associées ?")) return;
        const next = createInferenceConfiguration(config);
        next.gateways = next.gateways.filter(item => item.id !== gateway.id);
        for (const [taskId, route] of Object.entries(next.routes)) {
          if (route.kind === "gateway" && route.gatewayId === gateway.id) delete next.routes[taskId];
        }
        try { await persist(next); config = next; render(); setStatus("Gateway retirée."); }
        catch (error) { setStatus(error.message, true); }
      });
      actions.append(remove);
      card.append(actions);
      container.append(card);
    }
  }

  function render() {
    renderRoutes();
    renderProviderCards();
    renderGatewayCards();
  }

  function bindProviderPresets() {
    const select = byId("provider-preset");
    for (const preset of listProviderPresets()) {
      const option = document.createElement("option");
      option.value = preset.id;
      option.textContent = preset.label;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const preset = getProviderPreset(select.value);
      const apiKey = byId("provider-api-key");
      apiKey.required = !!preset?.requiresApiKey;
      apiKey.placeholder = preset?.requiresApiKey ? "Clé API du fournisseur"
        : preset?.local ? "Facultative pour ce moteur local" : "Clé API (facultative selon le fournisseur)";
      if (!preset) return;
      byId("provider-name").value = preset.name;
      byId("provider-protocol").value = preset.protocol;
      byId("provider-base-url").value = preset.baseUrl;
    });
  }

  function bindForms() {
    byId("provider-form").addEventListener("submit", async event => {
      event.preventDefault();
      try {
        const name = byId("provider-name").value.trim();
        const enabledTasks = selectedTasks("provider-task-options-list");
        if (!enabledTasks.length) throw new Error("Sélectionnez au moins une tâche pour ce fournisseur.");
        const base = slug(name);
        let id = base, suffix = 2;
        while (config.providers.some(provider => provider.id === id) || config.gateways.some(gateway => gateway.id === id)) id = base + "-" + suffix++;
        const provider = {
          id, name, protocol: byId("provider-protocol").value,
          baseUrl: byId("provider-base-url").value.trim(),
          enabledTasks, models: {}, credentialId: id
        };
        const next = createInferenceConfiguration(config);
        next.providers.push(provider);
        const validation = validateInferenceConfiguration(next, tasks);
        if (!validation.valid) throw new Error(validation.errors.join(" "));
        const apiKey = byId("provider-api-key").value;
        if (apiKey) await saveCredential(database, id, apiKey);
        try { await persist(next); }
        catch (error) {
          if (apiKey) await deleteCredential(database, id).catch(() => {});
          throw error;
        }
        config = next;
        event.target.reset();
        render();
        setStatus("Fournisseur ajouté. Définissez ses modèles puis choisissez les routes des tâches.");
      } catch (error) { setStatus(error.message, true); }
    });

    byId("gateway-form").addEventListener("submit", async event => {
      event.preventDefault();
      try {
        const name = byId("gateway-name").value.trim();
        const enabledTasks = selectedTasks("gateway-task-options-list");
        if (!enabledTasks.length) throw new Error("Sélectionnez au moins une tâche pour cette Gateway.");
        const base = slug(name);
        let id = base, suffix = 2;
        while (config.providers.some(provider => provider.id === id) || config.gateways.some(gateway => gateway.id === id)) id = base + "-" + suffix++;
        const gateway = {
          id, name, url: byId("gateway-url").value.trim(),
          enabledTasks, models: {}
        };
        const next = createInferenceConfiguration(config);
        next.gateways.push(gateway);
        const validation = validateInferenceConfiguration(next, tasks);
        if (!validation.valid) throw new Error(validation.errors.join(" "));
        await persist(next);
        config = next;
        event.target.reset();
        render();
        setStatus("Gateway ajoutée. Définissez ses modèles puis choisissez les routes des tâches.");
      } catch (error) { setStatus(error.message, true); }
    });
  }

  makeTaskCheckboxes("provider-task-options-list");
  makeTaskCheckboxes("gateway-task-options-list");
  let configurationWarning = null;
  if (writable) {
    const stored = await get(database, "settings", storageKey);
    if (stored?.value) {
      const candidate = createInferenceConfiguration(stored.value);
      const validation = validateInferenceConfiguration(candidate, tasks);
      if (validation.valid) config = candidate;
      else configurationWarning = validation.errors.join(" ");
    }
  }

  bindProviderPresets();
  bindForms();
  for (const form of document.querySelectorAll("#provider-form, #gateway-form")) {
    for (const field of form.querySelectorAll("input, select, button")) field.disabled = !writable;
  }
  render();
  if (configurationWarning) setStatus("Configuration locale invalide : " + configurationWarning, true);
  else if (!writable) setStatus("Stockage local indisponible : configuration en lecture seule.", true);
  else setStatus("Configuration des moteurs prête. Les routes sont indépendantes pour chaque tâche.");
}
