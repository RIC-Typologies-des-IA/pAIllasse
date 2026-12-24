import { validateScoringCriteria, normalizeScoringResult } from "../contracts.js";
import { request, responseJson } from "../http.js";

function validateScoringEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { throw new Error("Endpoint de scoring invalide."); }
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);
  if (!["https:", "http:"].includes(url.protocol) || (url.protocol !== "https:" && !local)) {
    throw new Error("HTTPS est obligatoire pour un endpoint de scoring distant.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("L'endpoint de scoring ne doit pas contenir d'identifiants, de paramètres secrets ou de fragment.");
  }
  return url.href;
}

export async function scoreWithHttpEndpoint({
  endpoint,
  model,
  credential = "",
  text,
  criteria,
  mode = "multilabel",
  fetchImpl = globalThis.fetch,
  signal
} = {}) {
  const url = validateScoringEndpoint(endpoint);
  if (typeof text !== "string" || !text.trim()) throw new Error("Le contenu à évaluer est vide.");
  const validatedCriteria = validateScoringCriteria(criteria);
  const headers = { "Content-Type": "application/json" };
  if (credential) headers.Authorization = "Bearer " + credential;
  const response = await request(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: model || undefined,
      text,
      mode,
      criteria: validatedCriteria
    }),
    credentials: "omit",
    signal
  }, fetchImpl);
  const data = await responseJson(response, "Erreur de scoring HTTP");
  return {
    scores: normalizeScoringResult(data, validatedCriteria),
    provenance: { provider: "http-scoring", model: model || null, endpoint: url }
  };
}

export function createHttpScoringProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    id: "http-scoring",
    tasks: ["scoring"],
    execute({ task, profile, payload, credential, signal }) {
      if (task !== "scoring") throw new Error("Tâche non prise en charge par le fournisseur HTTP.");
      return scoreWithHttpEndpoint({
        endpoint: profile.baseUrl,
        model: profile.model,
        credential,
        text: payload.text,
        criteria: payload.criteria,
        mode: payload.mode,
        fetchImpl,
        signal
      });
    }
  };
}
