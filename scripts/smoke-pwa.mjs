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
    if (pathname === "/mock-provider/v1/models") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ data: [
        { id: "mock-chat-model", name: "Mock Chat" },
        { id: "mock-judge-model", name: "Mock Judge" }
      ] }));
      return;
    }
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
  page.on("requestfailed", request => {
    if (request.url().includes("mock-provider")) console.log("Mock provider request failed:", request.url(), request.failure()?.errorText);
  });

  await page.goto(origin, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#runtime-status")?.textContent.includes("chargée et validée"));
  assert.match(await page.title(), /^pAIllasse/);
  assert.equal(await page.locator("#prompts-nav").isVisible(), true);

  await page.locator("#documents-nav").click();
  await page.waitForFunction(() => document.querySelector("#document-editor")?.value.includes("socle expérimental configurable"));
  await page.locator("#document-editor").fill("Variante locale du guide pour le smoke test.");
  await page.locator("#save-document").click();
  await page.waitForFunction(() => document.querySelector("#document-status")?.textContent.includes("Variante locale enregistrée"));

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

  await page.locator("#inference-nav").click();
  await page.locator("#provider-name").fill("Local test provider");
  await page.locator("#provider-base-url").fill(origin + "/mock-provider/v1");
  await page.locator("#provider-api-key").fill("test-secret-123");
  await page.locator('#provider-task-options-list input[value="conversation"]').check();
  await page.locator('#provider-task-options-list input[value="evaluation"]').check();
  await page.locator("#provider-form button").click();
  await page.waitForSelector("#provider-list .provider-card h3");
  await page.locator("#provider-list button").filter({ hasText: "Découvrir" }).first().click();
  await page.waitForFunction(() => {
    const status = document.querySelector("#inference-status");
    return status?.textContent.includes("modèles découverts") || status?.classList.contains("error");
  });
  const discoveryStatus = await page.locator("#inference-status").innerText();
  assert.match(discoveryStatus, /modèles découverts/, "Model discovery failed: " + discoveryStatus);
  await page.waitForFunction(() => document.querySelector('datalist#models-local-test-provider-conversation option[value="mock-chat-model"]') !== null);
  const conversationModel = page.locator('input[list="models-local-test-provider-conversation"]');
  await conversationModel.fill("mock-chat-model");
  await conversationModel.dispatchEvent("change");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Modèle enregistré"));
  const evaluationModel = page.locator('input[list="models-local-test-provider-evaluation"]');
  await evaluationModel.fill("mock-judge-model");
  await evaluationModel.dispatchEvent("change");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Modèle enregistré"));
  await page.locator('#task-routes select[data-task-id="conversation"]').selectOption("provider:local-test-provider");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Route enregistrée"));

  await page.locator("#gateway-name").fill("Shared gateway");
  await page.locator("#gateway-url").fill("https://gateway.example.test");
  await page.locator('#gateway-task-options-list input[value="transcription"]').check();
  await page.locator("#gateway-form button").click();
  await page.waitForSelector("#gateway-list .provider-card h3");
  const gatewayModel = page.locator('input[list="gateway-models-shared-gateway-transcription"]');
  await gatewayModel.fill("speech-model");
  await gatewayModel.dispatchEvent("change");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Modèle de Gateway enregistré"));
  await page.locator('#task-routes select[data-task-id="transcription"]').selectOption("gateway:shared-gateway");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Route enregistrée"));

  const credentialCheck = await page.evaluate(async () => {
    const request = indexedDB.open("paillasse-paillasse");
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction("settings", "readonly");
    const store = transaction.objectStore("settings");
    const read = key => new Promise((resolve, reject) => {
      const item = store.get(key);
      item.onsuccess = () => resolve(item.result);
      item.onerror = () => reject(item.error);
    });
    const [configuration, credential] = await Promise.all([
      read("inference-config:paillasse"), read("credential:local-test-provider")
    ]);
    db.close();
    return {
      credentialEncrypted: Boolean(credential?.encrypted),
      plaintextLeaked: JSON.stringify(configuration).includes("test-secret-123") ||
        JSON.stringify(credential).includes("test-secret-123")
    };
  });
  assert.equal(credentialCheck.credentialEncrypted, true);
  assert.equal(credentialCheck.plaintextLeaked, false);

  await page.locator("#prompts-nav").click();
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
  await page.locator("#documents-nav").click();
  await page.waitForFunction(() => document.querySelector("#document-editor")?.value.includes("Variante locale du guide"));
  await page.locator("#reset-document").click();
  await page.waitForFunction(() => document.querySelector("#document-status")?.textContent.includes("Version du produit restaurée"));
  await page.locator("#prompts-nav").click();
  await page.waitForFunction(() => document.querySelector("#profile-select").selectedOptions[0]?.textContent === "Second profile");
  assert.equal(await page.locator("#prompt-editor").inputValue(), "Version B — consignes alternatives.");
  await page.locator("#inference-nav").click();
  await page.waitForFunction(() => document.querySelector('#task-routes select[data-task-id="conversation"]')?.value === "provider:local-test-provider");
  assert.equal(await page.locator('#task-routes select[data-task-id="transcription"]').inputValue(), "gateway:shared-gateway");

  const collaborationSmoke = await page.evaluate(async () => {
    const { Y, createPeerSyncHub } = await import("./collaboration.js");
    const leftPeer = new RTCPeerConnection({ iceServers: [] });
    const rightPeer = new RTCPeerConnection({ iceServers: [] });
    const leftChannel = leftPeer.createDataChannel("paillasse-collaboration-v1");
    const allowPeer = async () => ({ allowed: true, permissions: ["read", "write"] });
    const leftDoc = new Y.Doc();
    const leftHub = createPeerSyncHub({
      doc: leftDoc, localPermissions: ["read", "write"], authorizePeer: allowPeer
    });
    await leftHub.attachDataChannel("right-browser", leftChannel);
    let rightDoc, rightHub;
    const rightChannelReady = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Le canal WebRTC distant n'a pas été créé.")), 15000);
      rightPeer.addEventListener("datachannel", event => {
        clearTimeout(timeout);
        rightDoc = new Y.Doc();
        rightHub = createPeerSyncHub({
          doc: rightDoc, localPermissions: ["read", "write"], authorizePeer: allowPeer
        });
        void rightHub.attachDataChannel("left-browser", event.channel)
          .then(() => resolve(event.channel), reject);
      }, { once: true });
    });
    const waitForIce = async peer => {
      if (peer.iceGatheringState === "complete") return;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("La collecte ICE n'est pas terminée.")), 15000);
        const changed = () => {
          if (peer.iceGatheringState !== "complete") return;
          clearTimeout(timeout);
          peer.removeEventListener("icegatheringstatechange", changed);
          resolve();
        };
        peer.addEventListener("icegatheringstatechange", changed);
      });
    };
    const waitForOpen = channel => {
      if (channel.readyState === "open") return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Le DataChannel WebRTC ne s'est pas ouvert.")), 15000);
        channel.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
        channel.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("Erreur d'ouverture du DataChannel.")); }, { once: true });
      });
    };
    const waitFor = async predicate => {
      for (let attempt = 0; attempt < 300; attempt++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error("Les documents Yjs n'ont pas convergé sur WebRTC.");
    };
    try {
      await leftPeer.setLocalDescription(await leftPeer.createOffer());
      await waitForIce(leftPeer);
      await rightPeer.setRemoteDescription(leftPeer.localDescription);
      await rightPeer.setLocalDescription(await rightPeer.createAnswer());
      await waitForIce(rightPeer);
      await leftPeer.setRemoteDescription(rightPeer.localDescription);
      const rightChannel = await rightChannelReady;
      await Promise.all([waitForOpen(leftChannel), waitForOpen(rightChannel)]);

      rightDoc.getText("content").insert(0, "beta");
      leftDoc.getText("content").insert(0, "alpha");
      await waitFor(() => {
        const left = leftDoc.getText("content").toString();
        const right = rightDoc.getText("content").toString();
        return left === right && left.includes("alpha") && left.includes("beta");
      });
      return {
        connected: leftChannel.readyState === "open" && rightChannel.readyState === "open",
        converged: leftDoc.getText("content").toString() === rightDoc.getText("content").toString(),
        content: leftDoc.getText("content").toString()
      };
    } finally {
      leftHub.close();
      rightHub?.close();
      leftDoc.destroy();
      rightDoc?.destroy();
      leftPeer.close();
      rightPeer.close();
    }
  });
  assert.equal(collaborationSmoke.connected, true);
  assert.equal(collaborationSmoke.converged, true);
  assert.ok(collaborationSmoke.content.includes("alpha"));
  assert.ok(collaborationSmoke.content.includes("beta"));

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
  await page.locator("#inference-nav").click();
  await page.waitForFunction(() => document.querySelector('#task-routes select[data-task-id="conversation"]')?.value === "provider:local-test-provider");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });

  assert.deepEqual(pageErrors, []);
  console.log("PWA browser smoke passed: product documents and local variants, prompt profiles, inference routing, encrypted credentials, Yjs convergence over a real WebRTC DataChannel, persistence and offline reload.");
} finally {
  await browser?.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
