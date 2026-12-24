import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("the shell exposes every DOM id referenced by its application module", async () => {
  const [html, app, inferenceUi, documentsUi] = await Promise.all([
    read("public/index.html"), read("public/app.js"), read("public/inference-ui.js"), read("public/documents-ui.js")
  ]);
  const ids = [...(app + "\\n" + inferenceUi + "\\n" + documentsUi).matchAll(/byId\("([^"]+)"\)/g)].map(match => match[1]);
  const missing = [...new Set(ids)].filter(id => !html.includes(`id="${id}"`));
  assert.deepEqual(missing, []);
});

test("the shell has accessible navigation, logo and prompt editor controls", async () => {
  const html = await read("public/index.html");
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /aria-label="Espaces de travail"/);
  assert.match(html, /alt="Logo du Réseau Intelligence de la Complexité"/);
  assert.match(html, /id="prompt-editor"/);
  assert.match(html, /id="save-prompt"/);
  assert.match(html, /id="create-profile-form"/);
  assert.match(html, /id="inference-nav"/);
  assert.match(html, /id="provider-form"/);
  assert.match(html, /id="gateway-form"/);
  assert.match(html, /id="documents-nav"/);
  assert.match(html, /id="document-editor"/);
});

test("the default product declares a generic prompt resource for the shared shell", async () => {
  const config = JSON.parse(await read("public/product.json"));
  assert.equal(config.product.id, "paillasse");
  assert.equal(config.capabilities.promptLibrary, true);
  assert.equal(config.prompts[0].kind, "system");
  assert.deepEqual(config.inference.tasks.map(task => task.kind), ["llm", "transcription", "scoring"]);
  assert.equal(config.scoringProfiles[0].dimensions.length, 2);
  assert.equal(config.documents[0].resource, "resources/guide.md");
  assert.equal(config.resources[config.prompts[0].id === "assistant-system" ? "systemPrompt" : "missing"], config.prompts[0].resource);
});

test("the service worker imports and caches the generated product resource manifest", async () => {
  const worker = await read("public/sw.js");
  const build = await read("scripts/build.mjs");
  assert.match(worker, /importScripts\("\.\/version\.js", "\.\/product-assets\.js"\)/);
  assert.match(worker, /PAILLASSE_PRODUCT_ASSETS/);
  assert.match(worker, /request.headers.has\("Authorization"\)/);
  assert.match(worker, /request.credentials === "include"/);
  assert.match(worker, /request.cache === "no-store"/);
  assert.match(worker, /request.mode !== "navigate"/);
  assert.match(build, /product-assets\.js/);
  assert.match(build, /referencedResources/);
});

test("the PWA manifest uses a relative scope suitable for product deployments", async () => {
  const manifest = JSON.parse(await read("public/manifest.webmanifest"));
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
});
