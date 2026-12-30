import test from "node:test";
import assert from "node:assert/strict";
import { chatCompletionMessage, transcribeAudio, fetchOpenAICompatibleModels } from "../src/inference/providers/openai-compatible.js";
import { chatCompletionAnthropic, fetchAnthropicModels } from "../src/inference/providers/anthropic.js";
import { listLemonadeScoringModels, listLemonadeTranscriptionModels, scoreWithLemonadeSystemOne } from "../src/inference/providers/lemonade.js";
import { scoreWithHttpEndpoint } from "../src/inference/providers/http-scoring.js";
import { createDefaultInferenceRegistry } from "../src/inference/providers/index.js";

const criteria = [
  { id: "quality", label: "Qualité", instructions: "Évaluer la qualité.", scale: { min: 0, max: 5 } },
  { id: "relevance", label: "Pertinence", instructions: "Évaluer la pertinence.", scale: { min: 0, max: 5 } }
];

test("OpenAI-compatible chat uses the selected model and bearer credential", async () => {
  let captured;
  const message = await chatCompletionMessage({
    baseUrl: "https://api.example/v1",
    model: "model-a",
    credential: "secret",
    messages: [{ role: "user", content: "Bonjour" }],
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Bonjour." } }] }), { status: 200 });
    }
  });
  assert.equal(captured.url, "https://api.example/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer secret");
  assert.equal(JSON.parse(captured.options.body).model, "model-a");
  assert.equal(message.content, "Bonjour.");
});

test("OpenAI-compatible model discovery returns a normalized catalog", async () => {
  const models = await fetchOpenAICompatibleModels({
    baseUrl: "http://127.0.0.1:11434/v1",
    fetchImpl: async url => {
      assert.equal(url, "http://127.0.0.1:11434/v1/models");
      return new Response(JSON.stringify({ data: [{ id: "model-b" }, { id: "model-a", context_length: 8192 }] }), { status: 200 });
    }
  });
  assert.deepEqual(models.map(item => item.id), ["model-a", "model-b"]);
  assert.equal(models[0].context, 8192);
});

test("transcription uploads an audio Blob and returns normalized text", async () => {
  let captured;
  const text = await transcribeAudio({
    baseUrl: "https://speech.example/v1",
    model: "whisper-model",
    credential: "speech-secret",
    audioBlob: new Blob(["audio"], { type: "audio/webm" }),
    filename: "sample.webm",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ text: "  texte transcrit  " }), { status: 200 });
    }
  });
  assert.equal(captured.url, "https://speech.example/v1/audio/transcriptions");
  assert.equal(captured.options.headers.Authorization, "Bearer speech-secret");
  assert.equal(captured.options.body.get("model"), "whisper-model");
  assert.equal(captured.options.body.get("file").name, "sample.webm");
  assert.equal(text, "texte transcrit");
});

test("Anthropic uses its Messages API and translates tool calls", async () => {
  let captured;
  const message = await chatCompletionAnthropic({
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-test",
    credential: "anthropic-secret",
    messages: [
      { role: "system", content: "Règle système" },
      { role: "user", content: "Utilise un outil" },
      { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "lookup", arguments: "{\"term\":\"RIC\"}" } }] },
      { role: "tool", tool_call_id: "call-1", content: "résultat" }
    ],
    tools: [{ type: "function", function: { name: "lookup", description: "Recherche", parameters: { type: "object", properties: { term: { type: "string" } } } } }],
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ content: [
        { type: "text", text: "Terminé" },
        { type: "tool_use", id: "call-2", name: "lookup", input: { term: "suite" } }
      ] }), { status: 200 });
    }
  });
  assert.equal(captured.url, "https://api.anthropic.com/v1/messages");
  assert.equal(captured.options.headers["x-api-key"], "anthropic-secret");
  assert.equal(captured.body.system, "Règle système");
  assert.equal(captured.body.messages[1].content[0].type, "tool_use");
  assert.equal(captured.body.messages[2].content[0].type, "tool_result");
  assert.equal(message.content, "Terminé");
  assert.equal(message.tool_calls[0].function.name, "lookup");
});

test("Anthropic model discovery uses native authentication", async () => {
  const models = await fetchAnthropicModels({
    baseUrl: "https://api.anthropic.com/v1",
    credential: "key",
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.anthropic.com/v1/models?limit=1000");
      assert.equal(options.headers["x-api-key"], "key");
      return new Response(JSON.stringify({ data: [{ id: "claude-b" }, { id: "claude-a" }] }), { status: 200 });
    }
  });
  assert.deepEqual(models.map(item => item.id), ["claude-a", "claude-b"]);
});

test("Lemonade discovery selects only local SystemOne scoring and transcription models", async () => {
  const payload = { data: [
    { id: "d3", recipe: "flm", labels: ["classification", "systemone"] },
    { id: "whisper", recipe: "flm", labels: ["transcription"] },
    { id: "chat", recipe: "flm", labels: ["chat"] },
    { id: "remote", recipe: "other", labels: ["classification", "systemone"] }
  ] };
  const fetchImpl = async () => new Response(JSON.stringify(payload), { status: 200 });
  const scoring = await listLemonadeScoringModels({ baseUrl: "http://127.0.0.1:13305/v1", fetchImpl });
  const transcription = await listLemonadeTranscriptionModels({ baseUrl: "http://127.0.0.1:13305/v1", fetchImpl });
  assert.deepEqual(scoring.map(item => item.id), ["d3"]);
  assert.deepEqual(transcription.map(item => item.id), ["whisper"]);
  await assert.rejects(() => listLemonadeScoringModels({ baseUrl: "https://remote.example", fetchImpl }), /doit rester local/);
});

test("Lemonade SystemOne accepts arbitrary product criteria, not fixed domain dimensions", async () => {
  let captured;
  const result = await scoreWithLemonadeSystemOne({
    baseUrl: "http://127.0.0.1:13305/v1",
    model: "d3-ultra-FLM",
    text: "Texte à évaluer",
    criteria,
    fetchImpl: async (url, options) => {
      captured = { url, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ answers: {
        quality: { type: "noul", noul: 4.2 },
        relevance: { type: "noul", noul: 3.8 }
      } }), { status: 200 });
    }
  });
  assert.equal(captured.url, "http://127.0.0.1:13305/v1/systemone");
  assert.deepEqual(Object.keys(captured.body.questions), ["quality", "relevance"]);
  assert.deepEqual(result.scores, { quality: 4.2, relevance: 3.8 });
  assert.equal(result.provenance.provider, "lemonade-systemone");
});

test("generic HTTP scoring sends the product rubric and validates provider scores", async () => {
  let captured;
  const result = await scoreWithHttpEndpoint({
    endpoint: "https://scoring.example/v1/score",
    model: "generic-scorer",
    credential: "score-secret",
    text: "Texte à évaluer",
    criteria,
    mode: "multilabel",
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ scores: { quality: 4.5, relevance: 2.5 } }), { status: 200 });
    }
  });
  assert.equal(captured.url, "https://scoring.example/v1/score");
  assert.equal(captured.options.headers.Authorization, "Bearer score-secret");
  assert.deepEqual(captured.body.criteria.map(item => item.id), ["quality", "relevance"]);
  assert.deepEqual(result.scores, { quality: 4.5, relevance: 2.5 });
});

test("Lemonade provider requires a local endpoint for every inference task", async () => {
  const registry = createDefaultInferenceRegistry({ fetchImpl: async () => new Response("{}", { status: 200 }) });
  await assert.rejects(() => registry.execute({
    providerId: "lemonade",
    task: "llm",
    profile: { baseUrl: "https://remote.example", model: "model" },
    payload: { messages: [] }
  }), /doit rester local/);
});

test("default registry exposes providers only for their declared capabilities", async () => {
  const registry = createDefaultInferenceRegistry({ fetchImpl: async () => new Response("{}", { status: 200 }) });
  assert.deepEqual(registry.list("llm").map(provider => provider.id).sort(), ["anthropic", "lemonade", "openai-compatible"]);
  assert.deepEqual(registry.list("transcription").map(provider => provider.id).sort(), ["lemonade", "openai-compatible"]);
  assert.deepEqual(registry.list("scoring").map(provider => provider.id).sort(), ["http-scoring", "lemonade"]);
});
