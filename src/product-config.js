const SUPPORTED_CAPABILITIES = new Set([
  "experiments", "collaboration", "promptLibrary", "workflowEditor",
  "transcription", "scoring", "documents", "comments", "chat"
]);
const TASK_KINDS = new Set(["llm", "transcription", "scoring", "embedding", "classification"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;
const uniqueBy = (items, key) => new Set(items.map(item => item?.[key])).size === items.length;

function parseVersion(value) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(value || ""));
  return match ? match.slice(1).map(Number) : null;
}

function parseRuntimeRange(value) {
  if (!nonEmpty(value)) return null;
  const clauses = value.trim().split(/\s+/).map(clause => {
    const match = /^(>=|>|<=|<|=)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(clause);
    return match ? { operator: match[1] || "=", version: match.slice(2).map(Number) } : null;
  });
  return clauses.length && clauses.every(Boolean) ? clauses : null;
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

export function isValidRuntimeRange(range) {
  return parseRuntimeRange(range) !== null;
}

export function isRuntimeCompatible(range, runtimeVersion) {
  const clauses = parseRuntimeRange(range);
  const current = parseVersion(runtimeVersion);
  if (!clauses || !current) return false;
  return clauses.every(({ operator, version }) => {
    const comparison = compareVersions(current, version);
    if (operator === ">=") return comparison >= 0;
    if (operator === ">") return comparison > 0;
    if (operator === "<=") return comparison <= 0;
    if (operator === "<") return comparison < 0;
    return comparison === 0;
  });
}

export function isSafeProductResourcePath(value) {
  if (!nonEmpty(value) || !value.startsWith("resources/") || value.startsWith("/") || value.includes("\\") ||
      /^[a-z][a-z0-9+.-]*:/i.test(value) || value.includes("?") || value.includes("#")) return false;
  try {
    const segments = value.split("/").map(segment => decodeURIComponent(segment));
    return segments.every(segment => segment && !/[\\/]/.test(segment) && segment !== "." && segment !== "..");
  } catch {
    return false;
  }
}

export function validateProductConfig(config, { runtimeVersion } = {}) {
  const errors = [];
  if (!isRecord(config)) return { valid: false, errors: ["La configuration produit doit être un objet JSON."] };
  if (config.schemaVersion !== 1) errors.push("schemaVersion doit valoir 1.");

  const product = config.product;
  if (!isRecord(product)) {
    errors.push("product doit être un objet.");
  } else {
    if (!nonEmpty(product.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(product.id)) errors.push("product.id doit être un identifiant stable en minuscules.");
    for (const field of ["name", "shortName", "description"]) if (!nonEmpty(product[field])) errors.push(`product.${field} est requis.`);
    if (product.tagline !== undefined && typeof product.tagline !== "string") errors.push("product.tagline doit être une chaîne.");
  }

  if (config.presentation !== undefined && !isRecord(config.presentation)) {
    errors.push("presentation doit être un objet.");
  } else if (isRecord(config.presentation)) {
    const presentation = config.presentation;
    for (const field of ["workspaceTitle", "laboratoryTitle"]) {
      if (presentation[field] !== undefined && typeof presentation[field] !== "string") {
        errors.push(`presentation.${field} doit être une chaîne.`);
      }
    }
    const navigationKeys = new Set(["home", "prompts", "inference", "documents", "chat"]);
    if (presentation.navigation !== undefined) {
      if (!isRecord(presentation.navigation)) errors.push("presentation.navigation doit être un objet.");
      else for (const [key, value] of Object.entries(presentation.navigation)) {
        if (!navigationKeys.has(key)) errors.push(`Libellé de navigation inconnu : ${key}.`);
        if (!nonEmpty(value)) errors.push(`presentation.navigation.${key} doit être une chaîne non vide.`);
      }
    }
    if (presentation.principles !== undefined) {
      if (!Array.isArray(presentation.principles) || presentation.principles.length > 6) {
        errors.push("presentation.principles doit être un tableau de six éléments au maximum.");
      } else for (const [index, principle] of presentation.principles.entries()) {
        if (!isRecord(principle) || !nonEmpty(principle.title) || !nonEmpty(principle.description)) {
          errors.push(`presentation.principles[${index}] doit définir un titre et une description.`);
        }
      }
    }
    const themeKeys = new Set(["ink", "background", "surface", "border", "muted", "accent", "accentStrong", "accentSoft", "focus", "danger", "dangerSoft"]);
    if (presentation.theme !== undefined) {
      if (!isRecord(presentation.theme)) errors.push("presentation.theme doit être un objet.");
      else for (const [key, value] of Object.entries(presentation.theme)) {
        if (!themeKeys.has(key)) errors.push(`Couleur de thème inconnue : ${key}.`);
        if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) {
          errors.push(`presentation.theme.${key} doit être une couleur hexadécimale #RRGGBB.`);
        }
      }
    }
    const knownPresentationKeys = new Set(["workspaceTitle", "laboratoryTitle", "navigation", "principles", "theme"]);
    for (const key of Object.keys(presentation)) {
      if (!knownPresentationKeys.has(key)) errors.push(`Champ de présentation inconnu : ${key}.`);
    }
  }

  if (!isRecord(config.capabilities)) errors.push("capabilities doit être un objet.");
  else for (const [key, value] of Object.entries(config.capabilities)) {
    if (!SUPPORTED_CAPABILITIES.has(key)) errors.push(`Capacité inconnue : ${key}.`);
    if (typeof value !== "boolean") errors.push(`capabilities.${key} doit être booléen.`);
  }

  const collaboration = config.collaboration;
  if (config.capabilities?.collaboration === true && collaboration === undefined) {
    errors.push("collaboration doit définir la politique d'accès du produit lorsque la capacité est activée.");
  }
  if (collaboration !== undefined) {
    if (!isRecord(collaboration)) {
      errors.push("collaboration doit être un objet.");
    } else {
      const roles = Array.isArray(collaboration.roles) ? collaboration.roles : [];
      if (!Array.isArray(collaboration.roles) || roles.length === 0) {
        errors.push("collaboration.roles doit contenir au moins un rôle.");
      }
      if (!uniqueBy(roles, "id")) errors.push("Les identifiants de rôles de collaboration doivent être uniques.");
      for (const [index, role] of roles.entries()) {
        if (!isRecord(role) || !nonEmpty(role.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(role.id) ||
            !nonEmpty(role.label) || !Array.isArray(role.permissions) || role.permissions.length === 0 ||
            role.permissions.some(permission => !nonEmpty(permission) || !/^[a-z][a-z0-9:_-]{0,63}$/.test(permission)) ||
            new Set(role.permissions).size !== role.permissions.length) {
          errors.push(`collaboration.roles[${index}] doit définir un id, un label et des permissions uniques.`);
        }
      }
      if (!roles.some(role => role?.id === "owner")) errors.push("collaboration.roles doit définir le rôle owner.");
      if (!nonEmpty(collaboration.defaultRole) || !roles.some(role => role?.id === collaboration.defaultRole) ||
          collaboration.defaultRole === "owner") {
        errors.push("collaboration.defaultRole doit référencer un rôle non propriétaire existant.");
      }
      if (collaboration.requireOwnerApproval !== true) {
        errors.push("La version 1 exige requireOwnerApproval: true ; une invitation ne confère pas les droits du projet.");
      }
      if (!Number.isSafeInteger(collaboration.invitationLifetimeSeconds) ||
          collaboration.invitationLifetimeSeconds < 60 || collaboration.invitationLifetimeSeconds > 2592000) {
        errors.push("collaboration.invitationLifetimeSeconds doit être compris entre 60 secondes et 30 jours.");
      }
    }
  }

  if (config.inference !== undefined && !isRecord(config.inference)) errors.push("inference doit être un objet.");
  const taskValue = config.inference?.tasks ?? [];
  const tasks = Array.isArray(taskValue) ? taskValue : [];
  if (!Array.isArray(taskValue)) errors.push("inference.tasks doit être un tableau.");
  if (!uniqueBy(tasks, "id")) errors.push("Les identifiants de tâches d'inférence doivent être uniques.");
  for (const [index, task] of tasks.entries()) {
    if (!isRecord(task) || !nonEmpty(task.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(task.id) || !TASK_KINDS.has(task.kind)) {
      errors.push(`inference.tasks[${index}] doit définir un id stable et un kind pris en charge.`);
    }
    if (task?.label !== undefined && !nonEmpty(task.label)) errors.push(`inference.tasks[${index}].label doit être une chaîne non vide.`);
    if (task?.profile !== undefined && (typeof task.profile !== "string" || !task.profile.trim())) errors.push(`inference.tasks[${index}].profile doit être un identifiant de profil.`);
    if (task?.kind !== "scoring" && task?.profile !== undefined) errors.push(`Seule une tâche de scoring peut référencer un profil.`);
    if (task?.kind === "scoring" && config.capabilities?.scoring !== true) errors.push(`La tâche ${task.id} exige la capacité scoring.`);
    if (task?.kind === "transcription" && config.capabilities?.transcription !== true) errors.push(`La tâche ${task.id} exige la capacité transcription.`);
  }

  const conversationPolicy = config.conversationPolicy;
  if (config.capabilities?.chat === true && conversationPolicy === undefined) {
    errors.push("conversationPolicy est requise lorsque la capacité chat est activée.");
  }
  if (conversationPolicy !== undefined) {
    if (!isRecord(conversationPolicy)) {
      errors.push("conversationPolicy doit être un objet.");
    } else {
      const allowedKeys = new Set(["taskId", "allowedScopes", "allowedVisibilities"]);
      for (const key of Object.keys(conversationPolicy)) {
        if (!allowedKeys.has(key)) errors.push(`Champ conversationPolicy inconnu : ${key}.`);
      }
      if (!nonEmpty(conversationPolicy.taskId) || !/^[a-z0-9][a-z0-9.-]*$/.test(conversationPolicy.taskId)) {
        errors.push("conversationPolicy.taskId doit référencer une tâche de dialogue.");
      } else if (!tasks.some(task => task?.id === conversationPolicy.taskId && task?.kind === "llm")) {
        errors.push("conversationPolicy.taskId doit référencer une tâche d'inférence de type llm.");
      }
      const scopes = conversationPolicy.allowedScopes;
      if (!Array.isArray(scopes) || scopes.length === 0 ||
          scopes.some(scope => !["personal", "project"].includes(scope)) ||
          new Set(scopes).size !== scopes.length) {
        errors.push("conversationPolicy.allowedScopes doit contenir personal et/ou project, sans doublons.");
      }
      const visibilityMap = conversationPolicy.allowedVisibilities;
      if (!isRecord(visibilityMap)) {
        errors.push("conversationPolicy.allowedVisibilities doit être un objet.");
      } else {
        for (const scope of Object.keys(visibilityMap)) {
          if (!Array.isArray(scopes) || !scopes.includes(scope)) {
            errors.push(`Visibilité définie pour une portée non autorisée : ${scope}.`);
          }
        }
        for (const scope of Array.isArray(scopes) ? scopes : []) {
          const visibilities = visibilityMap[scope];
          if (!Array.isArray(visibilities) || visibilities.length === 0 ||
              visibilities.some(value => !["private", "project"].includes(value)) ||
              new Set(visibilities).size !== visibilities.length) {
            errors.push(`conversationPolicy.allowedVisibilities.${scope} doit définir des visibilités valides et uniques.`);
            continue;
          }
          if (scope === "personal" && (visibilities.length !== 1 || visibilities[0] !== "private")) {
            errors.push("Une conversation personal doit rester private.");
          }
        }
      }
      if (Array.isArray(scopes) && scopes.includes("project") &&
          (config.capabilities?.collaboration !== true || collaboration === undefined)) {
        errors.push("La portée project exige la capacité collaboration et sa politique d'accès.");
      }
      if (config.capabilities?.chat === true && !tasks.some(task => task?.id === conversationPolicy.taskId && task?.kind === "llm")) {
        errors.push("La capacité chat exige une tâche llm valide dans conversationPolicy.taskId.");
      }
    }
  }

  const profileValue = config.scoringProfiles ?? [];
  const profiles = Array.isArray(profileValue) ? profileValue : [];
  if (!Array.isArray(profileValue)) errors.push("scoringProfiles doit être un tableau.");
  if (!uniqueBy(profiles, "id")) errors.push("Les identifiants de profils de scoring doivent être uniques.");
  if (profiles.length && config.capabilities?.scoring !== true) errors.push("Les profils de scoring exigent la capacité scoring.");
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
      if (!isRecord(dimension) || !nonEmpty(dimension.id) || !nonEmpty(dimension.label) || !nonEmpty(dimension.instructions)) {
        errors.push(`scoringProfiles[${index}].dimensions[${dimensionIndex}] doit définir id, label et instructions.`);
      }
      if (dimension?.min !== undefined && (typeof dimension.min !== "number" || !Number.isFinite(dimension.min))) errors.push("La borne min d'une dimension doit être numérique et finie.");
      if (dimension?.max !== undefined && (typeof dimension.max !== "number" || !Number.isFinite(dimension.max))) errors.push("La borne max d'une dimension doit être numérique et finie.");
      if (typeof dimension?.min === "number" && typeof dimension?.max === "number" && dimension.min >= dimension.max) errors.push("La borne min d'une dimension doit être inférieure à sa borne max.");
    }
  }

  for (const [index, task] of tasks.entries()) {
    if (task?.profile && !profiles.some(profile => profile?.id === task.profile && profile?.taskId === task.id)) {
      errors.push(`inference.tasks[${index}].profile référence un profil de scoring absent ou associé à une autre tâche.`);
    }
  }

  const resourceValue = config.resources ?? {};
  const resources = isRecord(resourceValue) ? resourceValue : {};
  if (!isRecord(resourceValue)) errors.push("resources doit être un objet de chemins relatifs.");
  for (const [name, path] of Object.entries(resources)) {
    if (!nonEmpty(name) || !isSafeProductResourcePath(path)) errors.push(`Ressource invalide : ${name || "(sans nom)"}.`);
  }

  const promptValue = config.prompts ?? [];
  const prompts = Array.isArray(promptValue) ? promptValue : [];
  if (!Array.isArray(promptValue)) errors.push("prompts doit être un tableau.");
  if (!uniqueBy(prompts, "id")) errors.push("Les identifiants de prompts doivent être uniques.");
  if (prompts.length && config.capabilities?.promptLibrary !== true) errors.push("Les prompts produit exigent la capacité promptLibrary.");
  for (const [index, prompt] of prompts.entries()) {
    if (!isRecord(prompt) || !nonEmpty(prompt.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(prompt.id) ||
        !nonEmpty(prompt.name) || !["system", "template", "evaluation", "task"].includes(prompt.kind) ||
        !isSafeProductResourcePath(prompt.resource)) {
      errors.push(`prompts[${index}] doit définir id, name, kind et ressource relative valide.`);
    } else if (!Object.values(resources).includes(prompt.resource)) {
      errors.push(`Le prompt ${prompt.id} référence une ressource non déclarée.`);
    }
    if (prompt?.description !== undefined && typeof prompt.description !== "string") {
      errors.push(`prompts[${index}].description doit être une chaîne.`);
    }
  }

  const documentValue = config.documents ?? [];
  const documents = Array.isArray(documentValue) ? documentValue : [];
  if (!Array.isArray(documentValue)) errors.push("documents doit être un tableau.");
  if (!uniqueBy(documents, "id")) errors.push("Les identifiants de documents doivent être uniques.");
  for (const [index, document] of documents.entries()) {
    if (!isRecord(document) || !nonEmpty(document.id) || !/^[a-z0-9][a-z0-9.-]*$/.test(document.id) ||
        !nonEmpty(document.title) || !isSafeProductResourcePath(document.resource)) {
      errors.push(`documents[${index}] doit définir id, title et une ressource relative valide.`);
    } else if (!Object.values(resources).includes(document.resource)) {
      errors.push(`Le document ${document.id} référence une ressource non déclarée.`);
    }
    if (document?.format !== undefined && !["markdown", "json", "text"].includes(document.format)) {
      errors.push(`documents[${index}].format doit être markdown, json ou text.`);
    }
    for (const field of ["category", "usage", "impact"]) {
      if (document?.[field] !== undefined && typeof document[field] !== "string") {
        errors.push(`documents[${index}].${field} doit être une chaîne.`);
      }
    }
    if (document?.editable !== undefined && typeof document.editable !== "boolean") {
      errors.push(`documents[${index}].editable doit être booléen.`);
    }
  }

  if (documents.length && config.capabilities?.documents !== true) errors.push("Les documents produit exigent la capacité documents.");

  const workflowValue = config.workflows ?? [];
  const workflows = Array.isArray(workflowValue) ? workflowValue : [];
  if (!Array.isArray(workflowValue)) errors.push("workflows doit être un tableau.");
  if (!uniqueBy(workflows, "id")) errors.push("Les identifiants de workflows doivent être uniques.");
  for (const [index, workflow] of workflows.entries()) {
    if (!isRecord(workflow) || !nonEmpty(workflow.id) || !isSafeProductResourcePath(workflow.resource)) {
      errors.push(`workflows[${index}] doit définir un id et une ressource relative valide.`);
    } else if (!Object.values(resources).includes(workflow.resource)) {
      errors.push(`Le workflow ${workflow.id} référence une ressource non déclarée.`);
    }
  }

  if (!isRecord(config.storage) || !nonEmpty(config.storage.productId)) errors.push("storage.productId est requis.");
  else if (product?.id && config.storage.productId !== product.id) errors.push("storage.productId doit correspondre à product.id.");
  if (isRecord(config.storage) && config.storage.legacySources !== undefined) {
    if (!Array.isArray(config.storage.legacySources)) errors.push("storage.legacySources doit être un tableau.");
    else for (const [index, source] of config.storage.legacySources.entries()) {
      if (!isRecord(source) || source.kind !== "indexeddb" || !nonEmpty(source.database) ||
          !Number.isInteger(source.schemaVersion) || source.schemaVersion < 1) {
        errors.push(`storage.legacySources[${index}] doit décrire une base IndexedDB et sa version.`);
      }
    }
  }

  const runtimeRange = config.compatibility?.runtime;
  if (!isRecord(config.compatibility) || !isValidRuntimeRange(runtimeRange)) {
    errors.push("compatibility.runtime doit être une plage semver simple, par exemple >=0.1.0 <1.0.0.");
  } else if (runtimeVersion && !isRuntimeCompatible(runtimeRange, runtimeVersion)) {
    errors.push(`Le produit exige le runtime ${runtimeRange}, incompatible avec pAIllasse ${runtimeVersion}.`);
  }

  return { valid: errors.length === 0, errors };
}

export async function loadProductConfig({
  url = "./product.json",
  runtimeVersion = "0.1.0",
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("Fetch n'est pas disponible pour charger la configuration produit.");
  const response = await fetchImpl(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Configuration produit indisponible (${response.status}).`);
  let config;
  try { config = await response.json(); }
  catch { throw new Error("La configuration produit n'est pas un JSON valide."); }
  const validation = validateProductConfig(config, { runtimeVersion });
  if (!validation.valid) throw new Error("Configuration produit invalide : " + validation.errors.join(" "));
  return config;
}


export async function loadProductDocuments(config, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("Fetch n'est pas disponible pour charger les documents produit.");
  const documents = Array.isArray(config?.documents) ? config.documents : [];
  const loaded = [];
  for (const document of documents) {
    const response = await fetchImpl("./" + document.resource, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Document produit indisponible (${response.status}) : ${document.id}.`);
    const content = await response.text();
    const format = document.format || (document.resource.endsWith(".json") ? "json" :
      document.resource.endsWith(".md") ? "markdown" : "text");
    if (format === "json") {
      try { JSON.parse(content); }
      catch { throw new Error(`Le document JSON ${document.id} est invalide.`); }
    }
    loaded.push({ ...document, format, content });
  }
  return loaded;
}
