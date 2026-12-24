import { validateScoringCriteria, normalizeScoringResult } from "../contracts.js";
import { endpointFor, normalizeApiBase, request, responseJson, bearerHeaders } from "../http.js";
import { chatCompletionMessage, transcribeAudio, fetchOpenAICompatibleModels } from "./openai-compatible.js";

function requireLocalLemonade(baseUrl) {
  const base = normalizeApiBase(baseUrl);
  const url = new URL(base);
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);
  if (!local) throw new Error("Le service Lemonade doit rester local à cette machine.");
  return base;
}

async function listLemonadeModels({ baseUrl, credential = "", fetchImpl = globalThis.fetch, signal } = {}) {
  const base = requireLocalLemonade(baseUrl);
  const url = endpointFor(base, "/models") + "?show_all=true";
  const headers = {};
  if (credential) headers.Authorization = "Bearer " + credential;
  const response = await request(url, { headers, cache: "no-store", credentials: "omit", signal }, fetchImpl);
  const data = await responseJson(response, "Catalogue Lemonade indisponible");
  return data.data || data.models || [];
}

export async function listLemonadeTranscriptionModels(options = {}) {
  const items = await listLemonadeModels(options);
  return items.filter(item => item && item.recipe === "flm" && Array.isArray(item.labels) && item.labels.includes("transcription"))
    .map(item => ({ id: String(item.id || ""), downloaded: item.downloaded === true, size: item.size ?? null }))
    .filter(item => item.id)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export async function listLemonadeScoringModels(options = {}) {
  const items = await listLemonadeModels(options);
  return items.filter(item => item && item.recipe === "flm"
      && Array.isArray(item.labels) && item.labels.includes("classification") && item.labels.includes("systemone"))
    .map(item => ({ id: String(item.id || ""), downloaded: item.downloaded === true, size: item.size ?? null }))
    .filter(item => item.id)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export async function scoreWithLemonadeSystemOne({
  baseUrl,
  model,
  credential = "",
  text,
  criteria,
  fetchImpl = globalThis.fetch,
  signal
} = {}) {
  const base = requireLocalLemonade(baseUrl);
  if (typeof model !== "string" || !model.trim()) throw new Error("Renseignez le modèle de scoring.");
  if (typeof text !== "string" || !text.trim()) throw new Error("Le contenu à évaluer est vide.");
  const validatedCriteria = validateScoringCriteria(criteria);
  if (validatedCriteria.some(criterion => criterion.valueType !== "number")) {
    throw new Error("Le moteur SystemOne de Lemonade ne renvoie que des scores numériques.");
  }
  const questions = Object.fromEntries(validatedCriteria.map(criterion => [
    criterion.id,
    { type: "noul", instructions: criterion.label + "\n" + criterion.instructions }
  ]));
  const response = await request(endpointFor(base, "/systemone"), {
    method: "POST",
    headers: bearerHeaders(credential),
    body: JSON.stringify({ model, state: text, questions }),
    credentials: "omit",
    signal
  }, fetchImpl);
  const data = await responseJson(response, "Erreur de scoring Lemonade");
  const rawScores = {};
  for (const criterion of validatedCriteria) {
    const answer = data.answers?.[criterion.id];
    rawScores[criterion.id] = answer && typeof answer === "object"
      ? (answer.noul ?? answer.value)
      : answer;
  }
  return {
    scores: normalizeScoringResult(rawScores, validatedCriteria),
    provenance: { provider: "lemonade-systemone", model, endpoint: endpointFor(base, "/systemone") }
  };
}

export function createLemonadeProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    id: "lemonade",
    tasks: ["llm", "transcription", "scoring"],
    async execute({ task, profile, payload, credential, signal }) {
      requireLocalLemonade(profile.baseUrl);
      if (task === "llm") {
        return chatCompletionMessage({
          baseUrl: profile.baseUrl,
          model: profile.model,
          credential,
          messages: payload.messages,
          tools: payload.tools,
          temperature: payload.temperature,
          top_p: payload.top_p,
          max_tokens: payload.max_tokens,
          fetchImpl,
          signal
        });
      }
      if (task === "transcription") {
        return transcribeAudio({
          baseUrl: profile.baseUrl,
          model: profile.model,
          credential,
          audioBlob: payload.audioBlob,
          filename: payload.filename,
          fetchImpl,
          signal
        });
      }
      if (task === "scoring") {
        return scoreWithLemonadeSystemOne({
          baseUrl: profile.baseUrl,
          model: profile.model,
          credential,
          text: payload.text,
          criteria: payload.criteria,
          fetchImpl,
          signal
        });
      }
      throw new Error("Tâche non prise en charge par Lemonade : " + task);
    },
    discoverModels({ task, profile, credential, signal }) {
      requireLocalLemonade(profile.baseUrl);
      if (task === "llm") return fetchOpenAICompatibleModels({ baseUrl: profile.baseUrl, credential, fetchImpl, signal });
      if (task === "transcription") return listLemonadeTranscriptionModels({ baseUrl: profile.baseUrl, credential, fetchImpl, signal });
      if (task === "scoring") return listLemonadeScoringModels({ baseUrl: profile.baseUrl, credential, fetchImpl, signal });
      throw new Error("Découverte non prise en charge par Lemonade : " + task);
    }
  };
}
