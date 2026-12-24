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
    if (pathname === "/mock-provider/v1/chat/completions") {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body || "{}");
      if (payload.stream) {
        const separator = String.fromCharCode(10, 10);
        response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
        response.end([
          "data: " + JSON.stringify({ choices: [{ delta: { content: "Bonjour depuis " } }] }) + separator,
          "data: " + JSON.stringify({ choices: [{ delta: { content: "le modèle." } }] }) + separator,
          "data: [DONE]" + separator
        ].join(""));
      } else {
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({ choices: [{ message: payload.tools?.length
          ? { role: "assistant", content: null, tool_calls: [{ id: "probe-1", type: "function",
              function: { name: "paillasse_capability_probe", arguments: JSON.stringify({ token: "ok" }) } }] }
          : { role: "assistant", content: "ok" } }] }));
      }
      return;
    }
    if (pathname === "/mock-provider/v1/models") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ data: [
        { id: "mock-chat-model", name: "Mock Chat", type: "llm", context_length: 32768,
          supported_parameters: ["tools"], architecture: { input_modalities: ["text", "image"] } },
        { id: "mock-judge-model", name: "Mock Judge", type: "llm", supported_parameters: [],
          architecture: { input_modalities: ["text"] } }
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
  page.on("console", message => {
    if (message.text().startsWith("block ")) console.log("Browser:", message.text());
  });
  page.on("requestfailed", request => {
    if (request.url().includes("mock-provider")) console.log("Mock provider request failed:", request.url(), request.failure()?.errorText);
  });

  await page.goto(origin, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#runtime-status")?.textContent.includes("chargée et validée"));
  assert.match(await page.title(), /^pAIllasse/);
  assert.equal(await page.locator("#shell-product-name").textContent(), "pAIllasse");
  assert.equal(await page.locator("#workspace-eyebrow").textContent(), "Espace d'expérimentation");
  assert.equal(await page.locator("#home-nav").textContent(), "Accueil");
  assert.equal(await page.locator("#documents-nav").textContent(), "Laboratoire");
  assert.equal(await page.locator("#principles-list article").count(), 3);
  assert.equal(await page.locator("html").evaluate(element => getComputedStyle(element).getPropertyValue("--ric-ink").trim()), "#172b4d");
  const manifest = await page.evaluate(async () => (await fetch("./manifest.webmanifest")).json());
  assert.equal(manifest.name, "pAIllasse — Laboratoire IA du RIC");
  assert.equal(await page.locator("#prompts-nav").isVisible(), true);

  await page.locator("#documents-nav").click();
  await page.waitForFunction(() => document.querySelector("#document-editor")?.value.includes("socle expérimental configurable"));
  await page.locator("#document-editor").fill("Variante locale du guide pour le smoke test.");
  await page.locator("#save-document").click();
  await page.waitForFunction(() => document.querySelector("#document-status")?.textContent.includes("Variante locale enregistrée"));
  await page.waitForFunction(() => document.querySelector("#block-document-status")?.textContent.includes("Aucun document personnel"));

  await page.locator("#block-document-new").click();
  await page.waitForFunction(() => document.querySelector("#block-document-status")?.textContent.includes("Document personnel créé localement"));
  await page.locator("#block-document-title").fill("Compte rendu de test");
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test");
  await page.locator('[data-add-block="heading"]').click();
  const titleDomState = await page.evaluate(() => ({
    value: document.querySelector("#block-document-title")?.value,
    titleParent: document.querySelector("#block-document-title")?.parentElement?.className,
    editorContainsTitle: document.querySelector("#block-editor")?.contains(document.querySelector("#block-document-title")),
    editorParent: document.querySelector("#block-editor")?.parentElement?.className,
    titleCount: document.querySelectorAll("#block-document-title").length
  }));
  console.log("Title DOM state after first block:", JSON.stringify(titleDomState));
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test", "title changed after adding heading");
  await page.locator('#block-editor textarea[aria-label="Titre"]').fill("Objectif");
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test", "title changed after editing heading");
  await page.locator('[data-add-block="paragraph"]').click();
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test", "title changed after adding paragraph");
  await page.locator('#block-editor textarea[aria-label="Paragraphe"]').last().fill("Document personnel persistant.");
  await page.locator('[data-add-block="table"]').click();
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test", "title changed after adding table");
  await page.locator('#block-editor input[aria-label="Cellule 2, colonne 2"]').fill("validé");
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test");
  await page.locator("#block-document-save").click();
  await page.waitForFunction(() => document.querySelector("#block-document-status")?.textContent.includes("Document personnel enregistré"));
  await page.locator("#block-document-export").click();
  assert.match(await page.locator("#block-document-markdown").inputValue(), /Document personnel persistant/);
  assert.match(await page.locator("#block-document-markdown").inputValue(), /validé/);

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
  await page.locator("#provider-preset").selectOption("ollama");
  assert.equal(await page.locator("#provider-name").inputValue(), "Ollama");
  assert.equal(await page.locator("#provider-base-url").inputValue(), "http://127.0.0.1:11434/v1");
  await page.locator("#provider-preset").selectOption("");
  assert.equal(await page.locator("#provider-api-key").evaluate(input => input.required), false);
  await page.locator("#provider-name").fill("Local test provider");
  await page.locator("#provider-base-url").fill(origin + "/mock-provider/v1");
  await page.locator("#provider-api-key").fill("test-secret-123");
  await page.locator('#provider-task-options-list input[value="conversation"]').check();
  await page.locator('#provider-task-options-list input[value="evaluation"]').check();
  await page.locator("#provider-form button").click();
  await page.waitForSelector("#provider-list .provider-card h3");
  await page.locator("#provider-list button").filter({ hasText: "Tester l'accès au catalogue" }).first().click();
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Accès au catalogue confirmé"));
  assert.match(await page.locator("#inference-status").innerText(), /2 modèle\(s\) listé\(s\)/);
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
  await page.waitForFunction(() => document.querySelector('[data-capability="tools"][data-state="supported"]') !== null);
  await page.waitForFunction(() => document.querySelector('[data-capability="vision"][data-state="supported"]') !== null);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#provider-list button").filter({ hasText: "Tester l'appel d'outil" }).first().click();
  await page.waitForFunction(() => document.querySelector('[data-capability="tools"][data-source="probe"][data-state="supported"]') !== null);
  const evaluationModel = page.locator('input[list="models-local-test-provider-evaluation"]');
  await evaluationModel.fill("mock-judge-model");
  await evaluationModel.dispatchEvent("change");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Modèle enregistré"));
  await page.locator('#task-routes select[data-task-id="conversation"]').selectOption("provider:local-test-provider");
  await page.waitForFunction(() => document.querySelector("#inference-status")?.textContent.includes("Route enregistrée"));

  await page.locator("#chat-nav").click();
  await page.locator("#chat-new").click();
  await page.locator("#chat-route-select").selectOption({ label: "Local test provider · mock-chat-model" });
  assert.deepEqual(JSON.parse(await page.locator("#chat-route-select").inputValue()), {
    kind: "provider", id: "local-test-provider", model: "mock-chat-model"
  });
  await page.locator("#chat-input").fill("Bonjour pAIllasse");
  await page.locator("#chat-send").click();
  await page.waitForFunction(() => document.querySelector("#chat-messages")?.textContent.includes("Bonjour depuis le modèle."));
  assert.match(await page.locator("#chat-messages").innerText(), /Bonjour pAIllasse/);
  assert.match(await page.locator("#chat-messages").innerText(), /Bonjour depuis le modèle/);
  await page.waitForFunction(() => document.querySelector("#chat-status")?.textContent.includes("Réponse terminée"));
  assert.match(await page.locator("#chat-conversation-list").innerText(), /Bonjour pAIllasse/);
  await page.locator("#inference-nav").click();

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
  await page.waitForFunction(() => document.querySelector("#block-document-status")?.textContent.includes("Document personnel chargé") ||
    document.querySelector("#block-document-status")?.classList.contains("error"));
  const personalDocumentDebug = await page.evaluate(async () => {
    const request = indexedDB.open("paillasse-paillasse");
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise((resolve, reject) => {
      const read = db.transaction("documents", "readonly").objectStore("documents").getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    db.close();
    return {
      status: document.querySelector("#block-document-status")?.textContent,
      statusExists: Boolean(document.querySelector("#block-document-status")),
      pageTitle: document.title,
      runtimeStatus: document.querySelector("#runtime-status")?.textContent,
      options: [...document.querySelector("#block-document-select").options].map(option => option.textContent),
      records: records.map(record => ({ id: record.id, scope: record.scope, title: record.document?.title, revision: record.revision, contentRevision: record.document?.revision }))
    };
  });
  console.log("Personal document reload diagnostic:", JSON.stringify({ ...personalDocumentDebug, pageErrors }));
  assert.ok(personalDocumentDebug.options.includes("Compte rendu de test"), "Personal document was not restored: " + JSON.stringify(personalDocumentDebug));
  assert.equal(await page.locator("#block-document-title").inputValue(), "Compte rendu de test");
  assert.equal(await page.locator('#block-editor textarea[aria-label="Paragraphe"]').inputValue(), "Document personnel persistant.");
  await page.locator("#reset-document").click();
  await page.waitForFunction(() => document.querySelector("#document-status")?.textContent.includes("Version du produit restaurée"));
  await page.locator("#prompts-nav").click();
  await page.waitForFunction(() => document.querySelector("#profile-select").selectedOptions[0]?.textContent === "Second profile");
  assert.equal(await page.locator("#prompt-editor").inputValue(), "Version B — consignes alternatives.");
  await page.locator("#inference-nav").click();
  await page.waitForFunction(() => document.querySelector('#task-routes select[data-task-id="conversation"]')?.value === "provider:local-test-provider");
  assert.equal(await page.locator('#task-routes select[data-task-id="transcription"]').inputValue(), "gateway:shared-gateway");
  await page.locator("#chat-nav").click();
  await page.waitForFunction(() => document.querySelector("#chat-messages")?.textContent.includes("Bonjour depuis le modèle."));
  assert.match(await page.locator("#chat-conversation-list").innerText(), /Bonjour pAIllasse/);
  assert.deepEqual(JSON.parse(await page.locator("#chat-route-select").inputValue()), {
    kind: "provider", id: "local-test-provider", model: "mock-chat-model"
  });

  const collaborationSmoke = await page.evaluate(async () => {
    const {
      Y, createPeerSyncHub, createNostrSignalingSession, createWebRtcMesh,
      createInvitation, parseInvitationToken, createProjectIdentity, createLocalParticipantIdentity,
      createSessionIdentityProof, issueAccessGrant, saveAccessGrant, createProjectAccessPolicy
    } = await import("./collaboration.js");
    const network = {
      subscriptions: [],
      events: [],
      subscribe(relays, filter, params) {
        const subscription = { filter, params, closed: false };
        this.subscriptions.push(subscription);
        queueMicrotask(() => params.oneose?.());
        return { close() { subscription.closed = true; } };
      },
      publish(relays, event) {
        this.events.push(event);
        for (const subscription of this.subscriptions) {
          if (subscription.closed || !subscription.filter.kinds.includes(event.kind)) continue;
          const topics = subscription.filter["#d"] || [];
          if (!event.tags.some(tag => tag[0] === "d" && topics.includes(tag[1]))) continue;
          queueMicrotask(() => {
            if (!subscription.closed) subscription.params.onevent(event);
          });
        }
        return [Promise.resolve(event.id)];
      }
    };
    const createPool = () => ({
      subscribe: (...args) => network.subscribe(...args),
      publish: (...args) => network.publish(...args),
      destroy() {}
    });
    const projectId = "pAIllasse-browser-smoke";
    const relays = ["wss://relay-smoke.invalid"];
    const invitation = createInvitation({ projectId, relays, lifetimeSeconds: 3600 });
    const parsedInvitation = parseInvitationToken(invitation.token);
    const openSmokeDatabase = name => new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const settings = db.createObjectStore("settings", { keyPath: "id" });
        settings.createIndex("projectId", "projectId", { unique: false });
        const operations = db.createObjectStore("operations", { keyPath: "opId" });
        operations.createIndex("projectId", "projectId", { unique: false });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const deleteSmokeDatabase = name => new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    const ownerDatabaseName = "paillasse-collaboration-smoke-owner";
    const memberDatabaseName = "paillasse-collaboration-smoke-member";
    const ownerDatabase = await openSmokeDatabase(ownerDatabaseName);
    const memberDatabase = await openSmokeDatabase(memberDatabaseName);
    const ownerIdentity = await createProjectIdentity(ownerDatabase, projectId);
    const memberIdentity = await createLocalParticipantIdentity(memberDatabase);
    const roles = [
      { id: "owner", label: "Owner", permissions: ["read", "write", "comment", "invite", "manage_members", "manage_project"] },
      { id: "editor", label: "Editor", permissions: ["read", "write", "comment"] },
      { id: "reviewer", label: "Reviewer", permissions: ["read", "comment"] },
      { id: "viewer", label: "Viewer", permissions: ["read"] }
    ];
    const memberGrant = await issueAccessGrant({
      projectIdentity: ownerIdentity, projectId,
      subjectPublicKey: memberIdentity.publicKey, roleId: "editor", roles
    });
    await saveAccessGrant(ownerDatabase, memberGrant);
    const ownerAccessPolicy = createProjectAccessPolicy({
      database: ownerDatabase, projectId, ownerPublicKey: ownerIdentity.publicKey, roles
    });
    const memberAccessPolicy = createProjectAccessPolicy({
      database: memberDatabase, projectId, ownerPublicKey: ownerIdentity.publicKey, roles
    });
    const inviteSecret = parsedInvitation.secret;
    const signalingMessagesA = [], signalingMessagesB = [], nostrErrors = [];
    const meshStatesA = [], meshStatesB = [], meshErrorsA = [], meshErrorsB = [];
    const dataChannelsA = [], dataChannelsB = [];
    const [signalingA, signalingB] = await Promise.all([
      createNostrSignalingSession({
        relays: parsedInvitation.relays,
        projectId: parsedInvitation.projectId,
        inviteSecret,
        pool: createPool(),
        onError: error => nostrErrors.push(String(error?.message || error))
      }),
      createNostrSignalingSession({
        relays: parsedInvitation.relays,
        projectId: parsedInvitation.projectId,
        inviteSecret,
        pool: createPool(),
        onError: error => nostrErrors.push(String(error?.message || error))
      })
    ]);
    const summarizeSignal = message => ({
      type: message.type, from: message.from, to: message.to,
      connectionId: message.payload?.connectionId,
      descriptionType: message.payload?.description?.type,
      sdpLength: message.payload?.description?.sdp?.length,
      sdpHasApplication: message.payload?.description?.sdp?.includes("m=application"),
      sdpHasSctpPort: message.payload?.description?.sdp?.includes("sctp-port")
    });
    signalingA.subscribe(message => signalingMessagesA.push(summarizeSignal(message)));
    signalingB.subscribe(message => signalingMessagesB.push(summarizeSignal(message)));
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const allowPeer = async () => ({ allowed: true, permissions: ["read", "write"] });
    const hubA = createPeerSyncHub({
      doc: docA, localPermissions: ["read", "write"], authorizePeer: allowPeer
    });
    const hubB = createPeerSyncHub({
      doc: docB, localPermissions: ["read", "write"], authorizePeer: allowPeer
    });
    const meshA = createWebRtcMesh({
      signaling: signalingA,
      iceServers: [],
      projectId,
      identityProofProvider: context => createSessionIdentityProof({
        identity: ownerIdentity, projectId: context.projectId,
        sessionPublicKey: context.sessionPublicKey,
        signalingSessionId: context.signalingSessionId
      }),
      authorizePeer: ownerAccessPolicy,
      onPeerState: state => meshStatesA.push(state),
      onError: error => meshErrorsA.push(String(error?.message || error)),
      onDataChannel: async ({ peerId, channel }) => {
        dataChannelsA.push(peerId);
        await hubA.attachDataChannel(peerId, channel);
        return () => hubA.revokePeer(peerId);
      },
      helloIntervalMs: 1000,
      connectionTimeoutMs: 20000
    });
    const meshB = createWebRtcMesh({
      signaling: signalingB,
      iceServers: [],
      projectId,
      identityProofProvider: context => createSessionIdentityProof({
        identity: memberIdentity, projectId: context.projectId,
        sessionPublicKey: context.sessionPublicKey,
        signalingSessionId: context.signalingSessionId
      }),
      accessGrant: memberGrant,
      authorizePeer: memberAccessPolicy,
      onPeerState: state => meshStatesB.push(state),
      onError: error => meshErrorsB.push(String(error?.message || error)),
      onDataChannel: async ({ peerId, channel }) => {
        dataChannelsB.push(peerId);
        await hubB.attachDataChannel(peerId, channel);
        return () => hubB.revokePeer(peerId);
      },
      helloIntervalMs: 1000,
      connectionTimeoutMs: 20000
    });
    const waitFor = async predicate => {
      for (let attempt = 0; attempt < 1500; attempt++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error("La collaboration de bout en bout Nostr/WebRTC n'a pas convergé.");
    };
    try {
      await Promise.all([meshA.start(), meshB.start()]);
      try {
        await waitFor(() => meshA.connectedPeerIds.length === 1 && meshB.connectedPeerIds.length === 1);
      } catch (error) {
        throw new Error("Diagnostic WebRTC: " + JSON.stringify({
          peersA: meshA.peerIds, peersB: meshB.peerIds,
          connectedA: meshA.connectedPeerIds, connectedB: meshB.connectedPeerIds,
          signalsA: signalingMessagesA, signalsB: signalingMessagesB,
          statesA: meshStatesA, statesB: meshStatesB,
          errorsA: meshErrorsA, errorsB: meshErrorsB, nostrErrors,
          channelsA: dataChannelsA, channelsB: dataChannelsB,
          publishedEvents: network.events.length
        }));
      }
      docA.getText("content").insert(0, "alpha");
      docB.getText("content").insert(0, "beta");
      await waitFor(() => {
        const left = docA.getText("content").toString();
        const right = docB.getText("content").toString();
        return left === right && left.includes("alpha") && left.includes("beta");
      });
      const ownerAuthorization = meshStatesA.find(state => state.state === "authorized")?.authorization;
      const memberAuthorization = meshStatesB.find(state => state.state === "authorized")?.authorization;
      return {
        connected: meshA.connectedPeerIds.length === 1 && meshB.connectedPeerIds.length === 1,
        converged: docA.getText("content").toString() === docB.getText("content").toString(),
        content: docA.getText("content").toString(),
        ownerSideRole: ownerAuthorization?.roleId,
        memberSideRole: memberAuthorization?.roleId
      };
    } finally {
      meshA.close();
      meshB.close();
      hubA.close();
      hubB.close();
      signalingA.close();
      signalingB.close();
      docA.destroy();
      docB.destroy();
      ownerDatabase.close();
      memberDatabase.close();
      await deleteSmokeDatabase(ownerDatabaseName);
      await deleteSmokeDatabase(memberDatabaseName);
    }
  });
  assert.equal(collaborationSmoke.connected, true);
  assert.equal(collaborationSmoke.converged, true);
  assert.ok(collaborationSmoke.content.includes("alpha"));
  assert.ok(collaborationSmoke.content.includes("beta"));
  assert.equal(collaborationSmoke.ownerSideRole, "editor");
  assert.equal(collaborationSmoke.memberSideRole, "owner");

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
  console.log("PWA browser smoke passed: product documents, prompt profiles, inference routing, encrypted credentials, invitation token parsing, durable identity proofs, owner-signed role grants, WebRTC DataChannel and Yjs convergence, persistence and offline reload.");
} finally {
  await browser?.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
