import { createPromptLibraryState } from "./library.js";

export async function loadProductPrompts(config, {
  fetchImpl = globalThis.fetch,
  basePath = "./"
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("Fetch n'est pas disponible pour charger les prompts du produit.");
  const definitions = config?.prompts ?? [];
  if (!Array.isArray(definitions)) throw new Error("La liste des prompts du produit est invalide.");
  const prefix = basePath.endsWith("/") ? basePath : basePath + "/";
  const prompts = await Promise.all(definitions.map(async definition => {
    const response = await fetchImpl(prefix + definition.resource, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Ressource de prompt indisponible : ${definition.id} (${response.status}).`);
    return {
      id: definition.id,
      name: definition.name,
      description: definition.description || "",
      kind: "builtin",
      productKind: definition.kind,
      resource: definition.resource,
      content: await response.text()
    };
  }));
  return createPromptLibraryState({ prompts });
}
