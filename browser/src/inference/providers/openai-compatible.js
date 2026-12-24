import { endpointFor, normalizeApiBase, request, responseJson, bearerHeaders } from "../http.js";

export function chatCompletionsEndpoint(baseUrl) {
  return endpointFor(baseUrl, "/chat/completions");
}

export function audioTranscriptionsEndpoint(baseUrl) {
  return endpointFor(baseUrl, "/audio/transcriptions");
}

export async function chatCompletionMessage({
  baseUrl,
  model,
  credential = "",
  messages,
  tools = [],
  fetchImpl = globalThis.fetch,
  signal,
  temperature = 0.4,
  top_p,
  max_tokens,
  frequency_penalty,
  presence_penalty,
  seed,
  stop
} = {}) {
  if (typeof model !== "string" || !model.trim()) throw new Error("Renseignez l'identifiant exact du modèle.");
  if (!Array.isArray(messages)) throw new TypeError("messages doit être un tableau.");
  const body = { model, messages, temperature, stream: false };
  for (const [key, value] of Object.entries({ top_p, max_tokens, frequency_penalty, presence_penalty, seed, stop })) {
    if (value !== undefined) body[key] = value;
  }
  if (tools.length) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const response = await request(chatCompletionsEndpoint(baseUrl), {
    method: "POST",
    headers: bearerHeaders(credential),
    body: JSON.stringify(body),
    credentials: "omit",
    signal
  }, fetchImpl);
  const data = await responseJson(response, "Erreur fournisseur");
  const message = data.choices?.[0]?.message;
  if (!message) throw new Error("Réponse du fournisseur vide ou non reconnue.");
  return message;
}

export async function fetchOpenAICompatibleModels({ baseUrl, credential = "", fetchImpl = globalThis.fetch, signal } = {}) {
  const base = normalizeApiBase(baseUrl);
  const url = endpointFor(base, "/models");
  const headers = {};
  if (credential) headers.Authorization = "Bearer " + credential;
  const response = await request(url, { headers, cache: "no-store", credentials: "omit", signal }, fetchImpl);
  const payload = await responseJson(response, "Catalogue de modèles indisponible");
  const items = payload.data || payload.models || [];
  return items.map(item => {
    if (typeof item === "string") return { id: item, name: item };
    const id = String(item.id || item.slug || "");
    return {
      id,
      name: String(item.name || item.display_name || id),
      created: item.created ?? item.created_at ?? null,
      context: item.context_length ?? item.max_input_tokens ?? item.context_window ?? null,
      description: String(item.description || ""),
      provider: item.top_provider?.name || item.owned_by || item.provider || "",
      ...(Array.isArray(item.supported_parameters) ? { supported_parameters: item.supported_parameters } : {}),
      ...(Array.isArray(item.capabilities) ? { capabilities: item.capabilities } : {}),
      ...(Array.isArray(item.labels) ? { labels: item.labels } : {}),
      ...(typeof item.type === "string" ? { type: item.type } : {}),
      ...(item.architecture && typeof item.architecture === "object" ? { architecture: item.architecture } : {}),
      ...(Array.isArray(item.input_modalities) ? { input_modalities: item.input_modalities } : {})
    };
  }).filter(item => item.id).sort((a, b) => a.id.localeCompare(b.id));
}

export async function transcribeAudio({
  baseUrl,
  model,
  credential = "",
  audioBlob,
  filename = "audio.webm",
  fetchImpl = globalThis.fetch,
  signal
} = {}) {
  if (typeof model !== "string" || !model.trim()) throw new Error("Renseignez l'identifiant du modèle de transcription.");
  if (!audioBlob || typeof audioBlob.size !== "number" || audioBlob.size === 0) throw new Error("L'enregistrement audio est vide.");
  const form = new FormData();
  form.append("file", audioBlob, filename);
  form.append("model", model);
  const headers = {};
  if (credential) headers.Authorization = "Bearer " + credential;
  const response = await request(audioTranscriptionsEndpoint(baseUrl), {
    method: "POST",
    headers,
    body: form,
    credentials: "omit",
    signal
  }, fetchImpl);
  const data = await responseJson(response, "Erreur de transcription");
  const text = data.text || data.transcription;
  if (typeof text !== "string" || !text.trim()) throw new Error("La transcription est vide ou son format de réponse n'est pas reconnu.");
  return text.trim();
}

export function audioBufferToWav(audioBuffer, { sampleRate = 16000 } = {}) {
  const sourceRate = audioBuffer.sampleRate;
  const sourceLength = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;
  if (!sourceRate || !sourceLength || !channels) throw new Error("Données audio décodées invalides.");
  const outputLength = Math.max(1, Math.round(sourceLength * sampleRate / sourceRate));
  const mono = new Float32Array(sourceLength);
  for (let channelIndex = 0; channelIndex < channels; channelIndex++) {
    const channel = audioBuffer.getChannelData(channelIndex);
    for (let index = 0; index < sourceLength; index++) mono[index] += channel[index] / channels;
  }
  const pcm = new Int16Array(outputLength);
  for (let index = 0; index < outputLength; index++) {
    const position = index * sourceRate / sampleRate;
    const left = Math.floor(position);
    const fraction = position - left;
    const a = mono[Math.min(left, sourceLength - 1)];
    const b = mono[Math.min(left + 1, sourceLength - 1)];
    const value = Math.max(-1, Math.min(1, a + (b - a) * fraction));
    pcm[index] = value < 0 ? Math.round(value * 32768) : Math.round(value * 32767);
  }
  const bytes = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(bytes);
  const write = (offset, text) => {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let index = 0; index < pcm.length; index++) view.setInt16(44 + index * 2, pcm[index], true);
  return new Blob([bytes], { type: "audio/wav" });
}

export async function audioBlobToWav(blob, {
  AudioContextImpl = globalThis.AudioContext || globalThis.webkitAudioContext,
  sampleRate = 16000
} = {}) {
  if (!AudioContextImpl) throw new Error("Ce navigateur ne permet pas de convertir l'enregistrement en WAV.");
  let context;
  try {
    context = new AudioContextImpl();
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    return audioBufferToWav(decoded, { sampleRate });
  } catch (error) {
    throw new Error("Impossible de convertir l'enregistrement en WAV : " + (error?.message || String(error)));
  } finally {
    if (context && context.state !== "closed") await context.close().catch(() => {});
  }
}

export function createOpenAICompatibleProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    id: "openai-compatible",
    tasks: ["llm", "transcription"],
    async execute({ task, profile, payload, credential, signal }) {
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
          frequency_penalty: payload.frequency_penalty,
          presence_penalty: payload.presence_penalty,
          seed: payload.seed,
          stop: payload.stop,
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
      throw new Error("Tâche non prise en charge par OpenAI-compatible : " + task);
    },
    async discoverModels({ profile, credential, signal }) {
      return fetchOpenAICompatibleModels({ baseUrl: profile.baseUrl, credential, fetchImpl, signal });
    }
  };
}
