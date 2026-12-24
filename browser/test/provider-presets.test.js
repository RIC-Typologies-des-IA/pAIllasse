import test from "node:test";
import assert from "node:assert/strict";
import { getProviderPreset, listProviderPresets } from "../src/inference/provider-presets.js";

test("offers the cloud and local provider presets used by the setup flow", () => {
  assert.deepEqual(listProviderPresets().map(item => item.id), [
    "openai", "openrouter", "anthropic", "ollama", "lm-studio", "lemonade"
  ]);
});

test("keeps the protocol and endpoint explicit for Anthropic and OpenAI-compatible providers", () => {
  assert.equal(getProviderPreset("anthropic").protocol, "anthropic");
  assert.equal(getProviderPreset("anthropic").baseUrl, "https://api.anthropic.com/v1");
  assert.equal(getProviderPreset("openrouter").protocol, "openai-compatible");
  assert.equal(getProviderPreset("ollama").baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(getProviderPreset("lm-studio").baseUrl, "http://127.0.0.1:1234/v1");
  assert.equal(getProviderPreset("lemonade").protocol, "lemonade");
  assert.equal(getProviderPreset("lemonade").local, true);
});

test("returns independent preset values and handles unknown identifiers", () => {
  const first = getProviderPreset("openai");
  first.name = "changed";
  assert.equal(getProviderPreset("openai").name, "OpenAI");
  assert.equal(getProviderPreset("unknown"), null);
});
