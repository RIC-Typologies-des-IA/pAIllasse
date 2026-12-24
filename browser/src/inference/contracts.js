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
    return Object.freeze({ id, label: label.trim(), instructions: instructions.trim() });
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
    const value = Number(raw);
    if (raw === null || raw === undefined || raw === "" || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new RangeError("Score absent ou hors de l'intervalle [0, 1] pour " + criterion.id + ".");
    }
    normalized[criterion.id] = value;
  }
  return Object.freeze(normalized);
}
