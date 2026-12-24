const SUPPORTED_CAPABILITIES = new Set([
  "experiments",
  "collaboration",
  "promptLibrary",
  "workflowEditor",
  "transcription",
  "scoring",
  "documents",
  "comments"
]);

const TASK_KINDS = new Set(["llm", "transcription", "scoring", "embedding", "classification"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;
const uniqueBy = (items, key) => new Set(items.map(item => item?.[key])).size === items.length;

export function isSafeProductResourcePath(value) {
  if (!nonEmpty(value) || value.startsWith("/") || value.includes("\\") ||
      /^[a-z][a-z0-9+.-]*:/i.test(value) || value.includes("?") || value.includes("#")) return false;
  try {
    const segments = value.split("/").map(segment => decodeURIComponent(segment));
    return segments.every(segment => segment && segment !== "." && segment !== "..");
  } catch {
    return false;
  }
}

export function validateProductConfig(config) {
  const errors = [];
  if (!isRecord(config)) return { valid: false, errors: ["La configuration produit doit être un objet JSON."] };

  if (config.schemaVersion !== 1) errors.push("schemaVersion doit valoir 1.");

  const product = config.product;
  if (!isRecord(product)) {
    errors.push("product doit être un objet.");
  } else {
    if (!nonEmpty(product.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(product.id)) {
      errors.push("product.id doit être un identifiant stable en minuscules.");
    }
    for (const field of ["name", "shortName", "description"]) {
      if (!nonEmpty(product[field])) errors.push(`product.${field} est requis.`);
    }
    if (product.tagline !== undefined && typeof product.tagline !== "string") {
      errors.push("product.tagline doit être une chaîne.");
    }
  }

  if (!isRecord(config.presentation ?? {})) errors.push("presentation doit être un objet.");
  else for (const [key, value] of Object.entries(config.presentation ?? {})) {
    if (typeof value !== "string") errors.push(`presentation.${key} doit être une chaîne.`);
  }

  if (!isRecord(config.capabilities)) {
    errors.push("capabilities doit être un objet.");
  } else {
    for (const [key, value] of Object.entries(config.capabilities)) {
      if (!SUPPORTED_CAPABILITIES.has(key)) errors.push(`Capacité inconnue : ${key}.`);
      if (typeof value !== "boolean") errors.push(`capabilities.${key} doit être booléen.`);
    }
  }

  const tasks = config.inference?.tasks ?? [];
  if (!isRecord(config.inference ?? {}) || !Array.isArray(tasks)) {
    errors.push("inference.tasks doit être un tableau.");
  } else {
    if (!uniqueBy(tasks, "id")) errors.push("Les identifiants de tâches d'inférence doivent être uniques.");
    for (const [index, task] of tasks.entries()) {
      if (!isRecord(task) || !nonEmpty(task.id) || !TASK_KINDS.has(task.kind)) {
        errors.push(`inference.tasks[${index}] doit définir un id et un kind pris en charge.`);
      }
    }
  }

  const profiles = config.scoringProfiles ?? [];
  if (!Array.isArray(profiles)) {
    errors.push("scoringProfiles doit être un tableau.");
  } else {
    if (!uniqueBy(profiles, "id")) errors.push("Les identifiants de profils de scoring doivent être uniques.");
    for (const [index, profile] of profiles.entries()) {
      if (!isRecord(profile) || !nonEmpty(profile.id) || !nonEmpty(profile.taskId)) {
        errors.push(`scoringProfiles[${index}] doit définir id et taskId.`);
        continue;
      }
      const task = tasks.find(candidate => candidate?.id === profile.taskId);
      if (!task || task.kind !== "scoring") errors.push(`Le profil ${profile.id} doit référencer une tâche de scoring existante.`);
      if (!Array.isArray(profile.dimensions) || profile.dimensions.length === 0) {
        errors.push(`Le profil ${profile.id} doit définir au moins une dimension.`);
        continue;
      }
      if (!uniqueBy(profile.dimensions, "id")) errors.push(`Les dimensions du profil ${profile.id} doivent avoir des identifiants uniques.`);
      for (const [dimensionIndex, dimension] of profile.dimensions.entries()) {
        if (!isRecord(dimension) || !nonEmpty(dimension.id) ||
            !nonEmpty(dimension.label) || !nonEmpty(dimension.instructions)) {
          errors.push(`scoringProfiles[${index}].dimensions[${dimensionIndex}] doit définir id, label et instructions.`);
        }
        if (dimension?.min !== undefined && typeof dimension.min !== "number") errors.push("La borne min d'une dimension doit être numérique.");
        if (dimension?.max !== undefined && typeof dimension.max !== "number") errors.push("La borne max d'une dimension doit être numérique.");
        if (typeof dimension?.min === "number" && typeof dimension?.max === "number" && dimension.min >= dimension.max) {
          errors.push("La borne min d'une dimension doit être inférieure à sa borne max.");
        }
      }
    }
  }

  const resources = config.resources ?? {};
  if (!isRecord(resources)) {
    errors.push("resources doit être un objet de chemins relatifs.");
  } else {
    for (const [name, path] of Object.entries(resources)) {
      if (!nonEmpty(name) || !isSafeProductResourcePath(path)) {
        errors.push(`Ressource invalide : ${name || "(sans nom)"}.`);
      }
    }
  }

  const workflows = config.workflows ?? [];
  if (!Array.isArray(workflows)) {
    errors.push("workflows doit être un tableau.");
  } else {
    if (!uniqueBy(workflows, "id")) errors.push("Les identifiants de workflows doivent être uniques.");
    for (const [index, workflow] of workflows.entries()) {
      if (!isRecord(workflow) || !nonEmpty(workflow.id) || !isSafeProductResourcePath(workflow.resource)) {
        errors.push(`workflows[${index}] doit définir un id et une ressource relative valide.`);
      } else if (!Object.values(resources).includes(workflow.resource)) {
        errors.push(`Le workflow ${workflow.id} référence une ressource non déclarée.`);
      }
    }
  }

  if (!isRecord(config.storage) || !nonEmpty(config.storage.productId)) {
    errors.push("storage.productId est requis.");
  } else if (product?.id && config.storage.productId !== product.id) {
    errors.push("storage.productId doit correspondre à product.id.");
  }

  if (!isRecord(config.compatibility) || !nonEmpty(config.compatibility.runtime)) {
    errors.push("compatibility.runtime doit déclarer la plage de versions du runtime.");
  }

  return { valid: errors.length === 0, errors };
}

export async function loadProductConfig({
  url = "./product.json",
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("Fetch n'est pas disponible pour charger la configuration produit.");
  const response = await fetchImpl(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Configuration produit indisponible (${response.status}).`);
  let config;
  try {
    config = await response.json();
  } catch {
    throw new Error("La configuration produit n'est pas un JSON valide.");
  }
  const validation = validateProductConfig(config);
  if (!validation.valid) throw new Error("Configuration produit invalide : " + validation.errors.join(" "));
  return config;
}
