import test from "node:test";
import assert from "node:assert/strict";
import { assessCatalogCapabilities } from "../src/inference/model-capabilities.js";

test("uses explicit catalog metadata for tools, vision and chat", () => {
  const result = assessCatalogCapabilities({ type: "llm", supported_parameters: ["tools", "temperature"], architecture: { input_modalities: ["text", "image"] } });
  assert.equal(result.chat.status, "supported");
  assert.equal(result.tools.status, "supported");
  assert.equal(result.vision.status, "supported");
  assert.equal(result.streaming.status, "unknown");
  assert.equal(result.transcription.status, "unknown");
});

test("distinguishes explicit absence from missing metadata", () => {
  const result = assessCatalogCapabilities({ type: "llm", supported_parameters: [], architecture: { input_modalities: ["text"] } });
  assert.equal(result.tools.status, "unsupported");
  assert.equal(result.vision.status, "unsupported");
  assert.equal(result.chat.status, "supported");
});

test("recognizes embedding-only models without presenting them as chat models", () => {
  const result = assessCatalogCapabilities({ type: "embeddings" });
  assert.equal(result.chat.status, "unsupported");
  assert.equal(result.embeddings.status, "supported");
});

test("leaves absent metadata unknown and never guesses from model names", () => {
  const result = assessCatalogCapabilities({ id: "gpt-4o", name: "GPT-4o" });
  for (const capability of Object.values(result)) assert.equal(capability.status, "unknown");
});

test("normalizes explicit local-server capability labels", () => {
  const result = assessCatalogCapabilities({ type: "vlm", capabilities: ["completion", "tools", "vision", "transcription"] });
  assert.equal(result.chat.status, "supported");
  assert.equal(result.tools.status, "supported");
  assert.equal(result.vision.status, "supported");
  assert.equal(result.transcription.status, "supported");
});
