import test from "node:test";
import assert from "node:assert/strict";
import { loadProductPrompts } from "../src/prompts/product-prompts.js";
import { getPromptContent } from "../src/prompts/library.js";

const config = {
  prompts: [
    { id: "system", name: "System prompt", kind: "system", resource: "resources/system.md" },
    { id: "evaluation", name: "Evaluation rubric", kind: "evaluation", resource: "resources/evaluation.md", description: "Scoring instructions" }
  ]
};

test("loads product prompt resources into immutable built-in prompt entries", async () => {
  const calls = [];
  const library = await loadProductPrompts(config, {
    basePath: "./",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, text: async () => url.includes("system") ? "System instructions" : "Evaluation rubric" };
    }
  });
  assert.deepEqual(calls.map(call => call.url), ["./resources/system.md", "./resources/evaluation.md"]);
  assert.ok(calls.every(call => call.options.cache === "no-cache"));
  assert.equal(getPromptContent(library, "system"), "System instructions");
  assert.equal(library.prompts[1].kind, "builtin");
  assert.equal(library.prompts[1].productKind, "evaluation");
  assert.equal(library.prompts[1].description, "Scoring instructions");
});

test("supports a product deployed below the origin root", async () => {
  let requested;
  await loadProductPrompts({ prompts: [config.prompts[0]] }, {
    basePath: "/experiments/icare",
    fetchImpl: async url => {
      requested = url;
      return { ok: true, text: async () => "prompt" };
    }
  });
  assert.equal(requested, "/experiments/icare/resources/system.md");
});

test("fails explicitly when a declared prompt resource is unavailable", async () => {
  await assert.rejects(() => loadProductPrompts(config, {
    fetchImpl: async () => ({ ok: false, status: 404 })
  }), /Ressource de prompt indisponible/);
});

test("does not fetch anything when the product has no prompts", async () => {
  const library = await loadProductPrompts({ prompts: [] }, {
    fetchImpl: async () => { throw new Error("should not be called"); }
  });
  assert.equal(library.prompts.length, 0);
});
