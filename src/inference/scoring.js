import { chatCompletionMessage } from "../inference.js";

function validateScoringProfile(profile) {
  if (!profile || typeof profile !== "object" || typeof profile.id !== "string" || !profile.id.trim()) {
    throw new TypeError("Un profil de scoring valide est requis.");
  }
  if (!Array.isArray(profile.dimensions) || profile.dimensions.length === 0) {
    throw new Error("Le profil de scoring doit définir au moins une dimension.");
  }
  const ids = new Set();
  for (const dimension of profile.dimensions) {
    if (!dimension || typeof dimension.id !== "string" || !/^[a-z0-9][a-z0-9.-]*$/.test(dimension.id) ||
        typeof dimension.label !== "string" || !dimension.label.trim() ||
        typeof dimension.instructions !== "string" || !dimension.instructions.trim()) {
      throw new Error("Chaque dimension doit définir un identifiant, un libellé et des consignes.");
    }
    if (ids.has(dimension.id)) throw new Error("Les identifiants de dimensions doivent être uniques.");
    ids.add(dimension.id);
    const min = dimension.min ?? 0, max = dimension.max ?? 1;
    if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
      throw new Error("Les bornes d'une dimension doivent être numériques et min < max.");
    }
  }
}

export function buildScoringMessages(profile, text) {
  validateScoringProfile(profile);
  if (typeof text !== "string" || !text.trim()) throw new Error("Le texte à évaluer est vide.");
  const dimensions = profile.dimensions.map(dimension =>
    `- ${dimension.id} (${dimension.label}), de ${dimension.min ?? 0} à ${dimension.max ?? 1} : ${dimension.instructions}`
  ).join("\n");
  const system = [
    "You are a careful, evidence-based evaluation engine.",
    "Evaluate each dimension independently. Do not infer information that is absent from the text.",
    "Return only one valid JSON object, with exactly the requested dimension identifiers as keys and numeric scores as values.",
    "Do not add Markdown fences, explanations, or additional keys.",
    "Respect the minimum and maximum values declared for every dimension.",
    "",
    "Dimensions:",
    dimensions
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: text }
  ];
}

export async function scoreTextWithModel({
  baseUrl,
  model,
  apiKey = "",
  credentials = "omit",
  profile,
  text,
  fetchImpl = fetch,
  protocol,
  temperature = 0
} = {}) {
  const messages = buildScoringMessages(profile, text);
  const response = await chatCompletionMessage({
    baseUrl, model, apiKey, credentials, messages, fetchImpl, protocol,
    temperature, max_tokens: 1024
  });
  if (typeof response.content !== "string" || !response.content.trim()) {
    throw new Error("Le moteur de scoring n'a pas renvoyé de contenu JSON.");
  }

  let parsed;
  try { parsed = JSON.parse(response.content); }
  catch { throw new Error("Le moteur de scoring a renvoyé un JSON invalide."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("La réponse du moteur de scoring doit être un objet JSON.");
  }

  const expected = profile.dimensions.map(dimension => dimension.id).sort();
  const actual = Object.keys(parsed).sort();
  if (expected.length !== actual.length || expected.some((id, index) => id !== actual[index])) {
    throw new Error("La réponse du moteur de scoring ne correspond pas aux dimensions du profil.");
  }

  const scores = {};
  for (const dimension of profile.dimensions) {
    const value = parsed[dimension.id];
    const min = dimension.min ?? 0, max = dimension.max ?? 1;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(`Score invalide pour la dimension ${dimension.id} : valeur numérique entre ${min} et ${max} attendue.`);
    }
    scores[dimension.id] = value;
  }

  return {
    taskId: profile.taskId || null,
    profileId: profile.id,
    model,
    scores,
    createdAt: new Date().toISOString()
  };
}
