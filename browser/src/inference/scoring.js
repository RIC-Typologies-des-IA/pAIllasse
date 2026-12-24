import { validateScoringCriteria, normalizeScoringResult } from "./contracts.js";

function validateScoringProfile(profile) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    throw new TypeError("Un profil de scoring produit est requis.");
  }
  const mode = profile.mode || "multilabel";
  if (!["single-label", "multilabel"].includes(mode)) {
    throw new TypeError("Le mode de scoring doit être single-label ou multilabel.");
  }
  const criteria = validateScoringCriteria(profile.criteria);
  return { mode, criteria };
}

export function buildScoringMessages(profile, text) {
  const { mode, criteria } = validateScoringProfile(profile);
  if (typeof text !== "string" || !text.trim()) throw new Error("Le texte à évaluer est vide.");
  const definitions = criteria.map(criterion => {
    const range = criterion.valueType === "number"
      ? criterion.scale ? `number in [${criterion.scale.min}, ${criterion.scale.max}]` : "number"
      : criterion.valueType === "boolean"
        ? "boolean (true or false)"
        : `one category from [${criterion.allowedValues.join(", ")}]`;
    return `- ${criterion.id} (${criterion.label}): ${range}. ${criterion.instructions}`;
  }).join("\n");
  const system = [
    "You are a careful, evidence-based evaluation engine.",
    "Evaluate each criterion independently and use only evidence present in the supplied text.",
    "Return exactly one valid JSON object with the requested criterion identifiers as keys.",
    "Use the declared value type and allowed range for every criterion. Do not add Markdown fences or commentary.",
    `Classification mode: ${mode}.`,
    "",
    "Criteria:",
    definitions
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: text }
  ];
}

function assistantText(response) {
  const content = response?.content ?? response?.message?.content ??
    response?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.filter(block => block?.type === "text" && typeof block.text === "string")
      .map(block => block.text).join("\n").trim();
  }
  return "";
}

function parseModelScores(content, criteria) {
  if (!content) throw new Error("Le moteur de scoring n'a pas renvoyé de contenu JSON.");
  let parsed;
  try { parsed = JSON.parse(content); }
  catch { throw new Error("Le moteur de scoring a renvoyé un JSON invalide."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("La réponse du moteur de scoring doit être un objet JSON.");
  }
  const expected = criteria.map(criterion => criterion.id).sort();
  const actual = Object.keys(parsed).sort();
  if (expected.length !== actual.length || expected.some((id, index) => id !== actual[index])) {
    throw new Error("La réponse du moteur de scoring ne correspond pas aux critères du profil.");
  }
  return normalizeScoringResult(parsed, criteria);
}

/**
 * Evaluate text with either an LLM profile or a dedicated scoring provider.
 * The inference registry owns transport, authentication and provider-specific protocol details.
 */
export async function scoreTextWithInference({
  registry, inferenceProfile, scoringProfile, text, credential = null, signal
} = {}) {
  if (!registry || typeof registry.execute !== "function") throw new TypeError("Un registre d'inférence est requis.");
  if (!inferenceProfile || typeof inferenceProfile.provider !== "string" || !inferenceProfile.provider.trim()) {
    throw new TypeError("Un profil d'inférence est requis pour le scoring.");
  }
  if (!["llm", "scoring"].includes(inferenceProfile.task)) {
    throw new Error("Le profil d'inférence doit prendre en charge llm ou scoring.");
  }
  if (typeof text !== "string" || !text.trim()) throw new Error("Le texte à évaluer est vide.");
  const { mode, criteria } = validateScoringProfile(scoringProfile);
  let scores;
  let provenance;

  if (inferenceProfile.task === "scoring") {
    const result = await registry.execute({
      providerId: inferenceProfile.provider,
      task: "scoring",
      profile: inferenceProfile,
      payload: { text, criteria, mode },
      credential,
      signal
    });
    scores = normalizeScoringResult(result?.scores ?? result, criteria);
    provenance = result?.provenance || { provider: inferenceProfile.provider, model: inferenceProfile.model || null };
  } else {
    const messages = buildScoringMessages(scoringProfile, text);
    const response = await registry.execute({
      providerId: inferenceProfile.provider,
      task: "llm",
      profile: inferenceProfile,
      payload: { messages, temperature: 0, max_tokens: 1024 },
      credential,
      signal
    });
    scores = parseModelScores(assistantText(response), criteria);
    provenance = { provider: inferenceProfile.provider, model: inferenceProfile.model || null };
  }

  return {
    taskId: scoringProfile.taskId || null,
    profileId: scoringProfile.id || "product-scoring",
    inferenceProfileId: inferenceProfile.id || null,
    scores,
    provenance,
    createdAt: new Date().toISOString()
  };
}
