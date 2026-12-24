export const INFERENCE_TASKS = Object.freeze(["llm", "transcription", "scoring"]);
const SCORING_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function normalizeInferenceTask(task) {
  const aliases = { text: "llm", audio: "transcription" };
  const normalized = aliases[task] || task;
  if (!INFERENCE_TASKS.includes(normalized)) {
    throw new TypeError("Tâche d'inférence inconnue : " + task);
  }
  return normalized;
}

export function validateScoringCriteria(criteria) {
  if (!Array.isArray(criteria) || criteria.length === 0) {
    throw new TypeError("Au moins un critère de scoring est nécessaire.");
  }
  const ids = new Set();
  return Object.freeze(criteria.map((criterion, index) => {
    if (!criterion || typeof criterion !== "object" || Array.isArray(criterion)) {
      throw new TypeError("Critère de scoring invalide à l'index " + index + ".");
    }
    const { id, label, instructions } = criterion;
    if (typeof id !== "string" || !SCORING_ID.test(id)) {
      throw new TypeError("Identifiant de critère invalide à l'index " + index + ".");
    }
    if (ids.has(id)) throw new Error("Identifiant de critère dupliqué : " + id);
    ids.add(id);
    if (typeof label !== "string" || !label.trim()) throw new TypeError("Libellé manquant pour le critère " + id + ".");
    if (typeof instructions !== "string" || !instructions.trim()) throw new TypeError("Consigne manquante pour le critère " + id + ".");
    const valueType = criterion.valueType || "number";
    if (!["number", "boolean", "category"].includes(valueType)) throw new Error("Type de valeur inconnu pour " + id + ".");
    let scale;
    if (criterion.scale !== undefined) {
      if (valueType !== "number" || !criterion.scale || typeof criterion.scale !== "object" || Array.isArray(criterion.scale)) {
        throw new Error("Échelle numérique invalide pour " + id + ".");
      }
      const { min, max } = criterion.scale;
      if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
        throw new Error("Bornes d'échelle invalides pour " + id + ".");
      }
      scale = Object.freeze({ min, max });
    }
    let allowedValues;
    if (criterion.allowedValues !== undefined) {
      if (valueType !== "category" || !Array.isArray(criterion.allowedValues) || criterion.allowedValues.length === 0
        || criterion.allowedValues.some(value => typeof value !== "string" || !value.trim())
        || new Set(criterion.allowedValues).size !== criterion.allowedValues.length) {
        throw new Error("Valeurs catégorielles invalides pour " + id + ".");
      }
      allowedValues = Object.freeze([...criterion.allowedValues]);
    }
    if (valueType === "category" && !allowedValues) throw new Error("Valeurs catégorielles requises pour " + id + ".");
    return Object.freeze({
      id,
      label: label.trim(),
      instructions: instructions.trim(),
      valueType,
      ...(scale ? { scale } : {}),
      ...(allowedValues ? { allowedValues } : {})
    });
  }));
}

export function normalizeScoringResult(result, criteria) {
  const validatedCriteria = validateScoringCriteria(criteria);
  const scores = result?.scores && typeof result.scores === "object" ? result.scores : result;
  if (!scores || typeof scores !== "object" || Array.isArray(scores)) {
    throw new TypeError("Résultat de scoring invalide.");
  }
  const normalized = {};
  for (const criterion of validatedCriteria) {
    const raw = scores[criterion.id];
    if (raw === null || raw === undefined || raw === "") {
      throw new TypeError("Valeur de score absente pour " + criterion.id + ".");
    }
    if (criterion.valueType === "boolean") {
      if (typeof raw !== "boolean") throw new TypeError("Valeur booléenne invalide pour " + criterion.id + ".");
      normalized[criterion.id] = raw;
      continue;
    }
    if (criterion.valueType === "category") {
      if (typeof raw !== "string" || !criterion.allowedValues.includes(raw)) {
        throw new TypeError("Valeur catégorielle invalide pour " + criterion.id + ".");
      }
      normalized[criterion.id] = raw;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || (criterion.scale && (value < criterion.scale.min || value > criterion.scale.max))) {
      throw new RangeError("Score numérique invalide pour " + criterion.id + ".");
    }
    normalized[criterion.id] = value;
  }
  return Object.freeze(normalized);
}
