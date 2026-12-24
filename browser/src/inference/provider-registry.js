import { normalizeInferenceTask } from "./contracts.js";

export function createInferenceProviderRegistry() {
  const providers = new Map();

  function register(provider) {
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) {
      throw new TypeError("Définition de fournisseur invalide.");
    }
    if (typeof provider.id !== "string" || !provider.id.trim()) {
      throw new TypeError("Identifiant de fournisseur requis.");
    }
    if (!Array.isArray(provider.tasks) || provider.tasks.length === 0) {
      throw new TypeError("Un fournisseur doit déclarer au moins une tâche.");
    }
    if (typeof provider.execute !== "function") {
      throw new TypeError("Un fournisseur doit exposer execute().");
    }
    if (providers.has(provider.id)) throw new Error("Fournisseur déjà enregistré : " + provider.id);
    const normalized = Object.freeze({
      ...provider,
      tasks: Object.freeze([...new Set(provider.tasks.map(normalizeInferenceTask))])
    });
    providers.set(provider.id, normalized);
    return () => providers.delete(provider.id);
  }

  function get(providerId, task) {
    const normalizedTask = normalizeInferenceTask(task);
    const provider = providers.get(providerId);
    if (!provider) throw new Error("Fournisseur d'inférence inconnu : " + providerId);
    if (!provider.tasks.includes(normalizedTask)) {
      throw new Error("Le fournisseur " + providerId + " ne prend pas en charge " + normalizedTask + ".");
    }
    return provider;
  }

  async function execute({ providerId, task, profile, payload, credential = null, signal } = {}) {
    const provider = get(providerId, task);
    return provider.execute({ task: normalizeInferenceTask(task), profile, payload, credential, signal });
  }

  async function discover({ providerId, task, profile, credential = null, signal } = {}) {
    const provider = get(providerId, task);
    if (typeof provider.discoverModels !== "function") {
      throw new Error("Le fournisseur " + providerId + " ne propose pas de découverte de modèles.");
    }
    return provider.discoverModels({ task: normalizeInferenceTask(task), profile, credential, signal });
  }

  return Object.freeze({
    register,
    get,
    execute,
    discover,
    list: task => {
      const normalizedTask = normalizeInferenceTask(task);
      return [...providers.values()].filter(provider => provider.tasks.includes(normalizedTask));
    }
  });
}
