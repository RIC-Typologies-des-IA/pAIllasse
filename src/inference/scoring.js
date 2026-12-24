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
  if (!String(model || "").trim()) throw new Error("Renseignez l’identifiant exact du modèle.");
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

async function scoreWithLemonadeSystemOne({
  baseUrl, model, apiKey = "", profile, text, fetchImpl = fetch, credentials = "omit"
}) {
  validateScoringProfile(profile);
  if (typeof text !== "string" || !text.trim()) throw new Error("Le texte à évaluer est vide.");
  for (const dimension of profile.dimensions) {
    if ((dimension.min ?? 0) !== 0 || (dimension.max ?? 1) !== 1) {
      throw new Error("Lemonade SystemOne renvoie des probabilités comprises entre 0 et 1 ; le profil doit utiliser cette plage.");
    }
  }
  let parsed;
  try { parsed = new URL(baseUrl); }
  catch { throw new Error("Adresse Lemonade invalide."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
  if (parsed.protocol !== "http:" || !loopback || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Lemonade SystemOne doit rester local : HTTP sur localhost ou 127.0.0.1 uniquement.");
  }
  let pathname = parsed.pathname.replace(/\\/+$/, "");
  if (pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
  const url = parsed.origin + pathname + "/v1/systemone";
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = "Bearer " + apiKey;
  const questions = Object.fromEntries(profile.dimensions.map(dimension => [
    dimension.id, { type: "noul", instructions: dimension.instructions }
  ]));
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST", headers, credentials, cache: "no-store",
      body: JSON.stringify({ model, state: text, questions })
    });
  } catch (error) {
    throw new Error("Impossible de joindre Lemonade SystemOne : " + (error?.message || String(error)));
  }
  if (!response.ok) {
    let detail = "";
    try {
      const data = await response.json();
      detail = data.error?.message || data.message || "";
    } catch {}
    throw new Error("Lemonade SystemOne indisponible (" + response.status + ")" + (detail ? " : " + detail : ""));
  }
  const payload = await response.json();
  if (!payload?.answers || typeof payload.answers !== "object" || Array.isArray(payload.answers)) {
    throw new Error("Réponse Lemonade SystemOne non reconnue : answers absent.");
  }
  const expected = profile.dimensions.map(dimension => dimension.id).sort();
  const actual = Object.keys(payload.answers).sort();
  if (expected.length !== actual.length || expected.some((id, index) => id !== actual[index])) {
    throw new Error("La réponse Lemonade SystemOne ne correspond pas aux dimensions du profil.");
  }
  const scores = {};
  for (const dimension of profile.dimensions) {
    const answer = payload.answers[dimension.id];
    if (answer?.error) throw new Error("Scoring " + dimension.id + " refusé : " + (answer.message || answer.error));
    if (answer?.noul === undefined || answer?.noul === null) {
      throw new Error("Probabilité invalide pour la dimension " + dimension.id + ".");
    }
    const value = Number(answer.noul);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error("Probabilité invalide pour la dimension " + dimension.id + ".");
    }
    scores[dimension.id] = value;
  }
  return {
    taskId: profile.taskId || null,
    profileId: profile.id,
    model,
    providerProtocol: "lemonade-systemone",
    scores,
    createdAt: new Date().toISOString()
  };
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
  if (protocol === "lemonade-systemone") {
    return scoreWithLemonadeSystemOne({ baseUrl, model, apiKey, credentials, profile, text, fetchImpl });
  }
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
