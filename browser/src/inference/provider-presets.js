const PRESETS = [
  { id: "openai", label: "OpenAI", name: "OpenAI", protocol: "openai-compatible", baseUrl: "https://api.openai.com/v1", requiresApiKey: true },
  { id: "openrouter", label: "OpenRouter", name: "OpenRouter", protocol: "openai-compatible", baseUrl: "https://openrouter.ai/api/v1", requiresApiKey: true },
  { id: "anthropic", label: "Anthropic", name: "Anthropic", protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", requiresApiKey: true },
  { id: "ollama", label: "Ollama (local)", name: "Ollama", protocol: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", requiresApiKey: false, local: true },
  { id: "lm-studio", label: "LM Studio (local)", name: "LM Studio", protocol: "openai-compatible", baseUrl: "http://127.0.0.1:1234/v1", requiresApiKey: false, local: true },
  { id: "lemonade", label: "Lemonade (local)", name: "Lemonade", protocol: "lemonade", baseUrl: "http://127.0.0.1:1337/api/v1", requiresApiKey: false, local: true }
];

export function listProviderPresets() {
  return PRESETS.map(preset => ({ ...preset }));
}

export function getProviderPreset(id) {
  const preset = PRESETS.find(item => item.id === id);
  return preset ? { ...preset } : null;
}
