import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png"
};

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const resolved = resolve(dist, "." + pathname);
    if (resolved !== dist && !resolved.startsWith(dist + sep)) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    const file = pathname.endsWith("/") ? join(resolved, "index.html") : resolved;
    const body = await readFile(file);
    response.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    response.end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
});

let browser;
try {
  await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  await page.goto(origin, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#runtime-status")?.textContent.includes("chargée et validée"));
  assert.match(await page.title(), /^pAIllasse/);
  assert.equal(await page.locator("#prompts-nav").isVisible(), true);

  await page.locator("#prompts-nav").click();
  await page.waitForFunction(() => document.querySelector("#prompt-editor")?.value.includes("assistant expérimental"));
  await page.locator("#prompt-editor").fill("Version A — consignes de test.");
  await page.locator("#save-prompt").click();
  await page.waitForFunction(() => document.querySelector("#prompt-status")?.textContent.includes("Variante enregistrée"));

  await page.locator("#create-profile-name").fill("Second profile");
  await page.locator("#create-profile-form button").click();
  await page.waitForFunction(() => [...document.querySelector("#profile-select").options].some(option => option.textContent === "Second profile"));
  await page.locator("#prompt-editor").fill("Version B — consignes alternatives.");
  await page.locator("#save-prompt").click();
  await page.waitForFunction(() => document.querySelector("#prompt-status")?.textContent.includes("Variante enregistrée"));
  await page.locator("#compare-profiles").click();
  await page.waitForSelector("#profile-comparison article");
  const comparison = await page.locator("#profile-comparison").innerText();
  assert.match(comparison, /Version A/);
  assert.match(comparison, /Version B/);

  await page.locator("#create-prompt-name").fill("Prompt personnel");
  await page.locator("#create-prompt-content").fill("Contenu privé.");
  await page.locator("#create-prompt-form button").click();
  await page.waitForFunction(() => document.querySelector("#prompt-select").value.startsWith("personal-prompt-"));
  await page.locator("#prompt-name").fill("Prompt personnel renommé");
  await page.locator("#rename-prompt").click();
  await page.waitForFunction(() => [...document.querySelector("#prompt-select").options].some(option => option.textContent === "Prompt personnel renommé"));
  page.on("dialog", dialog => dialog.accept());
  await page.locator("#delete-prompt").click();
  await page.waitForFunction(() => document.querySelector("#prompt-select").value === "assistant-system");
  await page.waitForFunction(() => document.querySelector("#prompt-status")?.textContent.includes("Prompt personnel supprimé"));

  await page.reload({ waitUntil: "networkidle" });
  await page.locator("#prompts-nav").click();
  await page.waitForFunction(() => document.querySelector("#profile-select").selectedOptions[0]?.textContent === "Second profile");
  assert.equal(await page.locator("#prompt-editor").inputValue(), "Version B — consignes alternatives.");

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector("#runtime-status")?.textContent.includes("chargée et validée"));
  await page.locator("#prompts-nav").click();
  await page.waitForFunction(() => document.querySelector("#prompt-editor")?.value.includes("Version B"));
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });

  assert.deepEqual(pageErrors, []);
  console.log("PWA browser smoke passed: product config, prompt editing, profiles, comparison, persistence and offline reload.");
} finally {
  await browser?.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
