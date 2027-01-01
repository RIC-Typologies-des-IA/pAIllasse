import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml"
};
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    const target = path.resolve(root, "." + decodeURIComponent(url.pathname));
    if (target !== root && !target.startsWith(root + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    const info = await stat(target);
    const file = info.isDirectory() ? path.join(target, "index.html") : target;
    response.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream" });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404).end("Not found");
  }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const origin = "http://127.0.0.1:" + address.port;
let completionBody = null;
let sawAuthorization = false;
let sawNostrSubscription = false;
let sawNostrPublication = false;
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => { if (message.type() === "error") pageErrors.push(message.text()); });
  const mockNostrRelay = socket => {
    socket.onMessage(message => {
      let frame;
      try { frame = JSON.parse(String(message)); } catch { return; }
      if (frame[0] === "REQ" && typeof frame[1] === "string") {
        sawNostrSubscription = true;
        socket.send(JSON.stringify(["EOSE", frame[1]]));
      } else if (frame[0] === "EVENT" && frame[1]?.id) {
        sawNostrPublication = true;
        socket.send(JSON.stringify(["OK", frame[1].id, true, "accepted by deterministic smoke relay"]));
      }
    });
  };
  await page.routeWebSocket(/^wss:\/\/relay\.example\/?$/, mockNostrRelay);
  await page.routeWebSocket(/^wss:\/\/relay-two\.example\/?$/, mockNostrRelay);
  await page.route("http://127.0.0.1:11434/**", async route => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-max-age": "600"
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (request.url().endsWith("/v1/models")) {
      await route.fulfill({
        status: 200, headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ data: [{
          id: "qwen-test", name: "Qwen Test", type: "llm",
          supported_parameters: ["tools"], architecture: { input_modalities: ["text"] }
        }] })
      });
      return;
    }
    if (request.url().endsWith("/v1/chat/completions")) {
      completionBody = request.postDataJSON();
      sawAuthorization = request.headers().authorization === "Bearer local-test-secret";
      await route.fulfill({
        status: 200, headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "Bonjour depuis le modèle local." } }] })
      });
      return;
    }
    await route.fulfill({ status: 404, headers, body: "{}" });
  });

  await page.goto(origin + "/", { waitUntil: "networkidle" });
  const initialUi = await page.locator("#app").innerText();
  console.log("Initial application UI:", initialUi);
  if (pageErrors.length) console.log("Initial browser errors:", JSON.stringify(pageErrors));
  await page.getByRole("button", { name: "Moteurs", exact: true }).click({ timeout: 5000 });
  const dialog = page.locator("dialog.provider-dialog");
  await dialog.locator("select").nth(0).selectOption("ollama");
  await dialog.locator('input[type="password"]').fill("local-test-secret");
  await dialog.getByRole("button", { name: "Découvrir les modèles" }).click();
  await dialog.locator("select").nth(1).waitFor({ state: "visible" });
  await dialog.locator("select").nth(1).selectOption("qwen-test");
  if (!(await dialog.locator(".capability-summary").textContent()).includes("tools: supported")) {
    throw new Error("Les capacités explicites du catalogue n'ont pas été affichées.");
  }
  await dialog.getByRole("button", { name: "Enregistrer le moteur" }).click();
  await page.getByRole("button", { name: "Prompts", exact: true }).click();
  const promptDialog = page.locator("dialog.prompt-dialog");
  await promptDialog.getByRole("button", { name: "+ Nouveau prompt" }).click();
  await promptDialog.locator('input[type="text"]').nth(0).fill("Prompt de test");
  await promptDialog.locator('input[type="text"]').nth(1).fill("Vérifie le contexte système.");
  await promptDialog.locator("textarea").fill("Réponds toujours en français.");
  await promptDialog.getByRole("button", { name: "Enregistrer le prompt" }).click();
  await page.getByRole("button", { name: "+ Nouvelle" }).click();
  await page.locator(".chat-input").fill("Bonjour");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await page.getByText("Bonjour depuis le modèle local.", { exact: true }).waitFor({ timeout: 10000 });

  if (!completionBody) throw new Error("Aucun appel de complétion n'a été reçu.");
  if (!sawAuthorization) throw new Error("Le secret chiffré n'a pas été restitué au fournisseur.");
  const userMessages = completionBody.messages.filter(message => message.role === "user");
  if (userMessages.length !== 1 || userMessages[0].content !== "Bonjour") {
    throw new Error("Le contexte envoyé au fournisseur contient un message utilisateur dupliqué.");
  }
  const systemMessages = completionBody.messages.filter(message => message.role === "system");
  if (systemMessages.length !== 1 || systemMessages[0].content !== "Réponds toujours en français.") {
    throw new Error("Le prompt sélectionné n'a pas été appliqué au contexte de la conversation.");
  }

  const storedSettings = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("paillasse-browser");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("settings", "readonly").objectStore("settings").getAll();
        request.onsuccess = () => resolve(JSON.stringify(request.result));
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  });
  if (storedSettings.includes("local-test-secret")) {
    throw new Error("La clé API est présente en clair dans IndexedDB.");
  }

  await page.reload({ waitUntil: "networkidle" });
  await page.getByText("Bonjour depuis le modèle local.", { exact: true }).waitFor({ timeout: 10000 });
  await page.getByText("Bonjour", { exact: true }).first().waitFor();
  if (!(await page.locator(".chat-prompt-select").inputValue())) {
    throw new Error("Le prompt sélectionné n'a pas été conservé sur la conversation.");
  }

  await page.getByRole("button", { name: "Mes documents", exact: true }).click();
  await page.getByRole("button", { name: "+ Nouveau" }).click();
  await page.locator(".document-title-input").fill("Notes de test");
  await page.getByRole("button", { name: "+ Paragraphe" }).click();
  await page.locator(".block-textarea").fill("Bloc conservé après rechargement.");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await page.getByText(/Enregistré · révision 1/).waitFor({ timeout: 10000 });
  const documentBlock = page.locator(".block-textarea");
  await documentBlock.evaluate(node => {
    node.focus();
    node.setSelectionRange(0, 4);
    node.dispatchEvent(new Event("select", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Interroger le chat sur la sélection" }).click();
  await page.getByText(/Passage documentaire joint · Notes de test/).waitFor({ timeout: 5000 });
  await page.locator(".chat-input").fill("Explique ce passage.");
  await page.getByRole("button", { name: "Envoyer" }).click();
  const contextualMessage = page.locator(".chat-message.message-user").filter({ hasText: "Explique ce passage." }).last();
  await contextualMessage.waitFor({ timeout: 5000 });
  const contextualMessageText = await contextualMessage.locator(".message-content").textContent();
  if (!contextualMessageText.includes("Notes de test") || !contextualMessageText.includes("\nBloc")) {
    throw new Error("Le contexte documentaire sélectionné n'a pas été joint au message utilisateur.");
  }
  await page.waitForFunction(() => document.querySelectorAll(".chat-message.message-assistant").length >= 2);
  await page.getByRole("button", { name: "Mes documents", exact: true }).click();
  await page.getByRole("button", { name: "Notes de test", exact: true }).click();
  await page.locator(".block-textarea").waitFor();
  await documentBlock.click();
  await documentBlock.press("Home");
  await documentBlock.press("Shift+ArrowRight");
  await documentBlock.press("Shift+ArrowRight");
  await documentBlock.press("Shift+ArrowRight");
  await documentBlock.press("Shift+ArrowRight");
  await page.evaluate(() => { window.prompt = () => "À préciser dans ce passage."; });
  await page.getByRole("button", { name: "Commenter la sélection" }).click();
  await page.getByText("À préciser dans ce passage.", { exact: true }).waitFor({ timeout: 5000 });
  await page.evaluate(() => { window.prompt = () => "Je complète la remarque."; });
  await page.getByRole("button", { name: "Répondre" }).click();
  await page.getByText("Je complète la remarque.", { exact: true }).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Résoudre" }).click();
  await page.getByText(/Résolu/).waitFor({ timeout: 5000 });
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Mes documents", exact: true }).click();
  await page.getByRole("button", { name: "Notes de test", exact: true }).click();
  await page.locator(".block-textarea").waitFor();
  if (await page.locator(".block-textarea").inputValue() !== "Bloc conservé après rechargement.") {
    throw new Error("Le document personnel à blocs n'a pas été restauré.");
  }
  await page.getByText("À préciser dans ce passage.", { exact: true }).waitFor({ timeout: 5000 });
  await page.getByText("Je complète la remarque.", { exact: true }).waitFor({ timeout: 5000 });
  await page.getByText(/Résolu/).waitFor({ timeout: 5000 });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter Markdown" }).click();
  const download = await downloadPromise;
  if (download.suggestedFilename() !== "notes-de-test.md") throw new Error("Nom d'export Markdown inattendu.");


  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: "Projets", exact: true }).click();
  await page.getByRole("heading", { name: "Mes projets", exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Nom du projet" }).fill("Projet navigateur");
  await page.getByRole("textbox", { name: "Description du projet" }).fill("Projet créé pendant le smoke test.");
  await page.getByRole("textbox", { name: "Relais Nostr sécurisés" }).fill("wss://relay.example,wss://relay-two.example");
  await page.getByRole("button", { name: "Créer le projet" }).click();
  await page.getByRole("heading", { name: "Projet navigateur", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Inviter un participant", exact: true }).waitFor();
  const participantPublicKey = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("paillasse-browser");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("settings", "readonly").objectStore("settings").getAll();
        request.onsuccess = () => {
          const identity = request.result.find(item => item.key === "identity:participant:v1");
          resolve(identity?.value?.publicKey || null);
        };
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  });
  if (!participantPublicKey) throw new Error("L'identité participante locale n'a pas été créée.");
  await page.getByRole("textbox", { name: "Clé publique du participant" }).fill(JSON.stringify(participantPublicKey));
  await page.getByRole("button", { name: "Générer le paquet d'invitation" }).click();
  await page.waitForFunction(() => {
    const output = document.querySelector('textarea[aria-label="Paquet d\'invitation"]');
    const status = document.querySelector(".project-status");
    return Boolean(output?.value) || status?.dataset.kind === "error";
  });
  const invitationPackageText = await page.getByRole("textbox", { name: "Paquet d'invitation", exact: true }).inputValue();
  if (!invitationPackageText) {
    throw new Error("La création du paquet d'invitation a échoué : " + await page.locator(".project-status").textContent());
  }
  const invitationPackage = JSON.parse(invitationPackageText);
  if (!invitationPackage.invitationUrl.includes("#paillasse-invite=") ||
      invitationPackage.accessGrant.roleId !== "editor" ||
      !invitationPackage.accessGrant.signature) {
    throw new Error("Le paquet d'invitation signé n'a pas été généré correctement.");
  }
  await page.getByRole("button", { name: "Ouvrir", exact: true }).click();
  await page.getByRole("heading", { name: "Membres et accès", exact: true }).waitFor();
  await page.getByText("Éditeur · active", { exact: true }).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Révoquer l'accès" }).click();
  await page.getByText("Éditeur · revoked", { exact: true }).waitFor();

  await page.getByRole("button", { name: "Ouvrir la bibliothèque documentaire" }).click();
  try {
    await page.getByRole("heading", { name: "Documents du projet", exact: true }).waitFor({ timeout: 8000 });
  } catch {
    throw new Error("Ouverture de la bibliothèque impossible : " + await page.locator(".project-status").textContent());
  }
  await page.getByText(/Présence en direct/).waitFor();
  await page.getByRole("textbox", { name: "Nom du nouveau document" }).fill("Doc secondaire");
  await page.getByRole("button", { name: "Créer un document" }).click();
  await page.getByRole("textbox", { name: "Titre du document partagé" }).waitFor();
  const sharedBlock = page.getByRole("textbox", { name: "Bloc documentaire" }).first();
  await sharedBlock.fill("Passage partagé à interroger dans le chat.");
  await sharedBlock.evaluate(element => {
    element.focus();
    element.setSelectionRange(0, 15);
  });
  await page.getByRole("button", { name: "Interroger le chat sur la sélection" }).click();
  await page.getByText("Passage documentaire joint · Projet Projet navigateur · Doc secondaire", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Retirer", exact: true }).click();
  await page.getByRole("button", { name: "Projets", exact: true }).click();
  await page.getByRole("heading", { name: "Mes projets", exact: true }).waitFor();
  await page.getByRole("button", { name: "Ouvrir", exact: true }).click();
  await page.getByRole("heading", { name: "Membres et accès", exact: true }).waitFor();
  await page.getByRole("button", { name: "Ouvrir la bibliothèque documentaire" }).click();
  await page.getByRole("heading", { name: "Documents du projet", exact: true }).waitFor();
  const secondaryDocument = page.locator(".project-library-item").filter({ hasText: "Doc secondaire" });
  await secondaryDocument.waitFor();
  await page.evaluate(() => { window.prompt = () => "Doc secondaire renommé"; });
  await secondaryDocument.getByRole("button", { name: "Renommer" }).click();
  await page.getByText("Doc secondaire renommé", { exact: true }).waitFor();
  const renamedDocument = page.locator(".project-library-item").filter({ hasText: "Doc secondaire renommé" });
  await renamedDocument.getByRole("button", { name: "Archiver" }).click();
  await renamedDocument.waitFor({ state: "detached" });

  const projectStorage = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("paillasse-browser");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("projects", "readonly").objectStore("projects").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  });
  const createdProject = projectStorage.find(item => item.title === "Projet navigateur");
  if (!createdProject || createdProject.localRoleId !== "owner" || createdProject.documentInitialized !== false || createdProject.catalogInitialized !== true) {
    throw new Error("Le projet créé n'a pas été correctement persisté.");
  }
  if (Object.hasOwn(createdProject, "invitationSecret") || Object.hasOwn(createdProject, "secret")) {
    throw new Error("Un secret de rendez-vous a été persisté dans le projet.");
  }
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: "Projets", exact: true }).waitFor();
  console.log("Project workspace smoke passed: project creation, local persistence, invitation UI and navigation.");

  const hostPage = page;
  const followerPage = await context.newPage();
  const sessionCode = "smoke-" + randomUUID().slice(0, 8);
  const demoUrl = origin + "/presentation-demo.html";
  await hostPage.goto(demoUrl, { waitUntil: "networkidle" });
  await hostPage.locator("#participant-name").fill("Alice");
  await hostPage.locator("#session-code").fill(sessionCode);
  await hostPage.getByRole("button", { name: "Créer une session" }).click();
  await hostPage.locator("#workspace").waitFor({ state: "visible" });
  await followerPage.goto(demoUrl, { waitUntil: "networkidle" });
  await followerPage.locator("#participant-name").fill("Bob");
  await followerPage.locator("#session-code").fill(sessionCode);
  await followerPage.getByRole("button", { name: "Rejoindre la session" }).click();
  await hostPage.getByText("Bob", { exact: true }).waitFor({ timeout: 5000 });
  await followerPage.getByRole("button", { name: "Suivre la présentation" }).click();
  await hostPage.getByRole("button", { name: "Ouvrir les documents" }).click();
  await followerPage.locator("#local-state strong").getByText("/documents", { exact: true }).waitFor({ timeout: 5000 });
  await followerPage.getByRole("button", { name: "Quitter le suivi" }).click();
  await followerPage.locator("#local-state strong").getByText("/personnel", { exact: true }).waitFor();
  await hostPage.getByRole("button", { name: "Ouvrir les expériences" }).click();
  await followerPage.locator("#local-state strong").getByText("/personnel", { exact: true }).waitFor();
  await followerPage.getByRole("button", { name: "Suivre la présentation" }).click();
  await followerPage.locator("#local-state strong").getByText("/experiments", { exact: true }).waitFor({ timeout: 5000 });
  await hostPage.getByRole("button", { name: "Inviter comme co-présentateur" }).click();
  await followerPage.getByRole("button", { name: "Ouvrir le chat" }).click();
  await hostPage.locator("#local-state strong").getByText("/chat", { exact: true }).waitFor({ timeout: 5000 });
  await hostPage.getByRole("button", { name: "Proposer de donner la main" }).click();
  await followerPage.getByRole("button", { name: "Accepter la main" }).click();
  await hostPage.locator("#participants").getByText("Présentateur principal").waitFor({ timeout: 5000 });
  await followerPage.getByRole("button", { name: "Ouvrir les documents" }).click();
  await followerPage.locator("#local-state strong").getByText("/documents", { exact: true }).waitFor({ timeout: 5000 });
  await hostPage.getByRole("button", { name: "Terminer la session" }).click();
  await followerPage.getByText("Session terminée.", { exact: true }).waitFor({ timeout: 5000 });
  console.log("Presentation smoke passed: two tabs, real command propagation, opt-out/restore/resume, co-presenter commands, handoff and session end.");
  await followerPage.close();

  if (!sawNostrSubscription || !sawNostrPublication) {
    throw new Error("Le smoke test n'a pas exercé l'abonnement et la publication sur les relais Nostr déterministes.");
  }
  console.log("Nostr smoke passed: deterministic relay subscription and encrypted signaling publication.");
  console.log("Browser smoke passed: provider discovery, encrypted credential, chat history, private block document, anchored comment thread, reply, resolution and Markdown export.");
  await context.close();
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
