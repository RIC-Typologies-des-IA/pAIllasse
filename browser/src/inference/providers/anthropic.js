import { endpointFor, request, responseJson } from "../http.js";

export function anthropicEndpoint(baseUrl) {
  return endpointFor(baseUrl, "/messages");
}

export function anthropicHeaders(credential = "") {
  return {
    "Content-Type": "application/json",
    "x-api-key": credential,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true"
  };
}

function anthropicSystem(messages) {
  return messages
    .filter(message => message.role === "system")
    .map(message => typeof message.content === "string" ? message.content : "")
    .join("\n\n");
}

function toAnthropicMessages(messages) {
  return messages.filter(message => message.role !== "system").map(message => {
    if (message.role === "tool") {
      return {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: message.tool_call_id, content: String(message.content ?? "") }]
      };
    }
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      const blocks = [];
      if (typeof message.content === "string" && message.content) blocks.push({ type: "text", text: message.content });
      for (const call of message.tool_calls) {
        let input = {};
        try { input = JSON.parse(call.function?.arguments || "{}"); } catch { /* malformed arguments remain empty */ }
        blocks.push({ type: "tool_use", id: call.id, name: call.function?.name, input });
      }
      return { role: "assistant", content: blocks };
    }
    return {
      role: message.role === "assistant" ? "assistant" : "user",
      content: typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "")
    };
  });
}

function fromAnthropicMessage(data) {
  const blocks = data.content || [];
  const text = blocks.filter(block => block.type === "text").map(block => block.text || "").join("");
  const toolCalls = blocks.filter(block => block.type === "tool_use").map(block => ({
    id: block.id,
    type: "function",
    function: { name: block.name, arguments: JSON.stringify(block.input || {}) }
  }));
  return {
    role: "assistant",
    content: text || null,
    ...(toolCalls.length ? { tool_calls: toolCalls } : {})
  };
}

export async function chatCompletionAnthropic({
  baseUrl,
  model,
  credential = "",
  messages,
  tools = [],
  fetchImpl = globalThis.fetch,
  signal,
  temperature = 0.4,
  max_tokens = 4096
} = {}) {
  if (typeof model !== "string" || !model.trim()) throw new Error("Renseignez l'identifiant exact du modèle.");
  if (!Array.isArray(messages)) throw new TypeError("messages doit être un tableau.");
  const system = anthropicSystem(messages);
  const body = {
    model,
    messages: toAnthropicMessages(messages),
    max_tokens,
    temperature,
    stream: false
  };
  if (system) body.system = system;
  if (tools.length) {
    body.tools = tools.map(tool => ({
      name: tool.function?.name || tool.name,
      description: tool.function?.description || tool.description || "",
      input_schema: tool.function?.parameters || tool.input_schema || { type: "object", properties: {} }
    }));
  }
  const response = await request(anthropicEndpoint(baseUrl), {
    method: "POST",
    headers: anthropicHeaders(credential),
    body: JSON.stringify(body),
    credentials: "omit",
    signal
  }, fetchImpl);
  return fromAnthropicMessage(await responseJson(response, "Erreur Anthropic"));
}

export async function fetchAnthropicModels({ baseUrl, credential = "", fetchImpl = globalThis.fetch, signal } = {}) {
  const url = new URL(endpointFor(baseUrl, "/models"));
  url.searchParams.set("limit", "1000");
  const response = await request(url.href, {
    headers: {
      "x-api-key": credential,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    cache: "no-store",
    credentials: "omit",
    signal
  }, fetchImpl);
  const data = await responseJson(response, "Catalogue Anthropic indisponible");
  return (data.data || data.models || []).map(item => {
    const id = String(item.id || "");
    return {
      id,
      name: String(item.display_name || item.name || id),
      created: item.created_at || null,
      context: item.context_window || item.max_input_tokens || null
    };
  }).filter(item => item.id).sort((a, b) => a.id.localeCompare(b.id));
}

export function createAnthropicProvider({ fetchImpl = globalThis.fetch } = {}) {
  return {
    id: "anthropic",
    tasks: ["llm"],
    execute({ task, profile, payload, credential, signal }) {
      if (task !== "llm") throw new Error("Tâche non prise en charge par Anthropic : " + task);
      return chatCompletionAnthropic({
        baseUrl: profile.baseUrl,
        model: profile.model,
        credential,
        messages: payload.messages,
        tools: payload.tools,
        temperature: payload.temperature,
        max_tokens: payload.max_tokens,
        fetchImpl,
        signal
      });
    },
    discoverModels({ profile, credential, signal }) {
      return fetchAnthropicModels({ baseUrl: profile.baseUrl, credential, fetchImpl, signal });
    }
  };
}
