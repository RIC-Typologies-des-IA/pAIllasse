import { createInferenceProviderRegistry } from "../provider-registry.js";
import { createOpenAICompatibleProvider } from "./openai-compatible.js";
import { createAnthropicProvider } from "./anthropic.js";
import { createLemonadeProvider } from "./lemonade.js";
import { createHttpScoringProvider } from "./http-scoring.js";

export function createDefaultInferenceRegistry({ fetchImpl = globalThis.fetch } = {}) {
  const registry = createInferenceProviderRegistry();
  for (const provider of [
    createOpenAICompatibleProvider({ fetchImpl }),
    createAnthropicProvider({ fetchImpl }),
    createLemonadeProvider({ fetchImpl }),
    createHttpScoringProvider({ fetchImpl })
  ]) registry.register(provider);
  return registry;
}
