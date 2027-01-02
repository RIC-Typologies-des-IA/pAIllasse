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
let failedSecondExperimentItem = false;
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => { if (message.type() === "error") pageErrors.push(message.text()); });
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
      const messages = completionBody.messages || [];
      if (!failedSecondExperimentItem && messages.some(message => message.content === "deuxième élément")) {
        failedSecondExperimentItem = true;
        await route.fulfill({ status: 503, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ error: { message: "temporary smoke failure" } }) });
        return;
      }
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
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Mes documents", exact: true }).click();
  await page.getByRole("button", { name: "Notes de test", exact: true }).click();
  await page.locator(".block-textarea").waitFor();
  if (await page.locator(".block-textarea").inputValue() !== "Bloc conservé après rechargement.") {
    throw new Error("Le document personnel à blocs n'a pas été restauré.");
  }
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter Markdown" }).click();
  const download = await downloadPromise;
  if (download.suggestedFilename() !== "notes-de-test.md") throw new Error("Nom d'export Markdown inattendu.");


  // Exercise real workspaces, co-presentation and handoff across independent tabs.
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.locator(".chat-workspace").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Présenter", exact: true }).click();
  const appSessionCode = await page.locator(".presentation-session-code").inputValue();

  const appFollowerPage = await context.newPage();
  await appFollowerPage.goto(origin + "/", { waitUntil: "networkidle" });
  await appFollowerPage.getByRole("button", { name: "Mes documents", exact: true }).click();
  await appFollowerPage.getByRole("button", { name: "+ Nouveau", exact: true }).click();
  await appFollowerPage.locator(".document-title-input").fill("Brouillon local préservé");
  await appFollowerPage.getByRole("button", { name: "+ Paragraphe", exact: true }).click();
  await appFollowerPage.locator(".block-textarea").fill("Modification non enregistrée conservée pendant le suivi.");
  await appFollowerPage.locator(".presentation-session-code").fill(appSessionCode);
  await appFollowerPage.getByRole("button", { name: "Rejoindre", exact: true }).click();
  await appFollowerPage.getByRole("button", { name: "Suivre", exact: true }).waitFor({ timeout: 5000 });
  await appFollowerPage.getByRole("button", { name: "Suivre", exact: true }).click();
  await appFollowerPage.locator(".chat-workspace").waitFor({ timeout: 5000 });

  const observerPage = await context.newPage();
  await observerPage.goto(origin + "/", { waitUntil: "networkidle" });
  await observerPage.getByRole("button", { name: "Mes documents", exact: true }).click();
  await observerPage.getByRole("button", { name: "+ Nouveau", exact: true }).click();
  await observerPage.locator(".document-title-input").fill("Brouillon local préservé");
  await observerPage.getByRole("button", { name: "+ Paragraphe", exact: true }).click();
  await observerPage.locator(".block-textarea").fill("Modification non enregistrée conservée pendant le suivi.");
  await observerPage.getByRole("button", { name: "Chat", exact: true }).click();
  await observerPage.locator(".chat-workspace").waitFor({ timeout: 5000 });
  await observerPage.locator(".presentation-session-code").fill(appSessionCode);
  await observerPage.getByRole("button", { name: "Rejoindre", exact: true }).click();
  await observerPage.getByRole("button", { name: "Suivre", exact: true }).waitFor({ timeout: 5000 });
  await observerPage.getByRole("button", { name: "Suivre", exact: true }).click();
  await observerPage.locator(".chat-workspace").waitFor({ timeout: 5000 });

  // Promote one of the two participants, whichever is first in the coordinator roster.
  await page.locator(".presentation-participant-select").selectOption({ index: 0 });
  await page.getByRole("button", { name: "Inviter co-présentateur", exact: true }).click();
  let promotedPage = null;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await appFollowerPage.getByRole("button", { name: "Accepter la co-présentation", exact: true }).isVisible()) {
      promotedPage = appFollowerPage;
      break;
    }
    if (await observerPage.getByRole("button", { name: "Accepter la co-présentation", exact: true }).isVisible()) {
      promotedPage = observerPage;
      break;
    }
    await page.waitForTimeout(100);
  }
  if (!promotedPage) throw new Error("L'invitation de co-présentation n'a été reçue par aucun participant.");
  const otherFollowerPage = promotedPage === appFollowerPage ? observerPage : appFollowerPage;
  await promotedPage.getByRole("button", { name: "Accepter la co-présentation", exact: true }).click();
  const promotedInitialRoute = promotedPage === appFollowerPage ? "documents" : "chat";
  await promotedPage.getByRole("button", { name: "Quitter le suivi", exact: true }).click();
  await promotedPage.getByRole("button", { name: "Reprendre", exact: true }).waitFor({ timeout: 5000 });
  await promotedPage.locator(".presentation-status").filter({ hasText: "Suivi quitté" }).waitFor({ timeout: 5000 });
  try {
    await promotedPage.locator(promotedInitialRoute === "documents" ? ".documents-workspace" : ".chat-workspace").waitFor({ timeout: 5000 });
  } catch (error) {
    const debug = await promotedPage.evaluate(() => ({
      workspaces: [...document.querySelectorAll(".chat-workspace, .documents-workspace")].map(item => item.className),
      status: document.querySelector(".presentation-status")?.textContent,
      buttons: [...document.querySelectorAll("button")].filter(item => !item.hidden).map(item => item.textContent.trim())
    }));
    throw new Error("La sortie du suivi n'a pas restauré l'espace personnel : " + JSON.stringify(debug) + " · " + error.message);
  }
  if (promotedInitialRoute === "documents" &&
      await promotedPage.locator(".document-title-input").inputValue() !== "Brouillon local préservé") {
    throw new Error("Le contexte personnel du co-présentateur n'a pas été restauré après le suivi.");
  }
  await promotedPage.getByRole("button", { name: "Reprendre", exact: true }).click();
  await promotedPage.getByRole("button", { name: "Quitter le suivi", exact: true }).waitFor({ timeout: 5000 });
  await promotedPage.locator(".presentation-status").filter({ hasText: "Vous suivez la présentation" }).waitFor({ timeout: 5000 });
  try {
    await promotedPage.locator(".chat-workspace").waitFor({ timeout: 5000 });
  } catch (error) {
    const debug = await promotedPage.evaluate(() => ({
      workspaces: [...document.querySelectorAll(".chat-workspace, .documents-workspace")].map(item => item.className),
      status: document.querySelector(".presentation-status")?.textContent,
      buttons: [...document.querySelectorAll("button")].filter(item => !item.hidden).map(item => item.textContent.trim())
    }));
    throw new Error("La reprise n'a pas restauré le chat après le suivi : " + JSON.stringify(debug) + " · " + error.message);
  }

  // Transfer the lead role to the co-presenter, then verify their navigation is sequenced
  // by the original coordinator and applied by the other follower.
  await page.locator(".presentation-participant-select").selectOption({ index: 0 });
  await page.getByRole("button", { name: "Donner la main", exact: true }).click();
  await promotedPage.getByRole("button", { name: "Accepter la main", exact: true }).waitFor({ timeout: 5000 });
  await promotedPage.getByRole("button", { name: "Accepter la main", exact: true }).click();
  await promotedPage.getByRole("button", { name: "Mes documents", exact: true }).click();
  await promotedPage.locator(".documents-workspace").waitFor({ timeout: 5000 });
  await otherFollowerPage.locator(".documents-workspace").waitFor({ timeout: 5000 });
  await promotedPage.getByRole("button", { name: "Terminer", exact: true }).click();
  await promotedPage.locator(".presentation-status").filter({ hasText: /présentation est terminée/i }).waitFor({ timeout: 5000 });
  const otherInitialRoute = otherFollowerPage === appFollowerPage ? "documents" : "chat";
  await promotedPage.locator(promotedInitialRoute === "documents" ? ".documents-workspace" : ".chat-workspace").waitFor({ timeout: 5000 });
  await otherFollowerPage.locator(otherInitialRoute === "documents" ? ".documents-workspace" : ".chat-workspace").waitFor({ timeout: 5000 });
  for (const [participantPage, initialRoute] of [
    [promotedPage, promotedInitialRoute], [otherFollowerPage, otherInitialRoute]
  ]) {
    if (initialRoute === "chat") await participantPage.getByRole("button", { name: "Mes documents", exact: true }).click();
    if (await participantPage.locator(".block-textarea").inputValue() !== "Modification non enregistrée conservée pendant le suivi.") {
      throw new Error("Le brouillon personnel a été perdu après le transfert ou la fin de présentation.");
    }
  }
  await appFollowerPage.close();
  await observerPage.close();
  console.log("Real workspace presentation smoke passed: opt-in, leave/resume, co-presenter promotion, handoff, sequenced co-presenter navigation, and restoration of unsaved personal state.");

  await page.goto(origin + "/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Expériences", exact: true }).click();
  await page.getByLabel("Nom du nouveau projet").fill("Projet smoke");
  await page.getByRole("button", { name: "Créer un projet" }).click();
  await page.getByLabel("Titre de l'expérience").fill("Expérience smoke");
  await page.getByRole("button", { name: "Créer une expérience" }).click();
  await page.getByText("Expérience smoke", { exact: true }).waitFor();
  await page.getByLabel("Nom de la configuration").fill("Configuration smoke");
  await page.getByLabel("Profil d'inférence de la configuration").selectOption({ index: 1 });
  await page.getByLabel("Contenu JSON de la configuration").fill('{"systemPrompt":"Version A"}');
  await page.getByRole("button", { name: "Créer une configuration" }).click();
  await page.getByText("Configuration smoke", { exact: true }).waitFor();
  await page.getByLabel("Contenu JSON de la variante pour Configuration smoke").fill('{"prompt":"Version B"}');
  await page.getByRole("button", { name: "Créer une variante" }).click();
  await page.getByText("2 révision(s)", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Démarrer une session" }).click();
  await page.getByText("Session active", { exact: true }).waitFor();
  await page.getByLabel("Élément JSON à capturer dans la session").fill('{"input":"premier élément"}');
  await page.getByRole("button", { name: "Capturer l'élément" }).click();
  await page.getByText("1 élément(s) capturé(s)", { exact: false }).waitFor();
  await page.getByLabel("Élément JSON à capturer dans la session").fill('{"input":"deuxième élément"}');
  await page.getByRole("button", { name: "Capturer l'élément" }).click();
  await page.getByText("2 élément(s) capturé(s)", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Clôturer", exact: true }).click();
  await page.getByText("Session clôturée", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Créer un Dataset depuis cette session" }).click();
  await page.getByText(/Dataset créé :/).waitFor();
  await page.getByLabel("Nom du protocole").fill("Protocole smoke");
  await page.getByRole("button", { name: "Créer un protocole" }).click();
  await page.getByText("Protocole smoke", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Planifier un batch/ }).click();
  await page.getByText("Run planifié", { exact: true }).first().waitFor();
  if (await page.getByText("Run planifié", { exact: true }).count() !== 2) {
    throw new Error("Le protocole doit planifier un Run par révision de configuration.");
  }
  await page.getByRole("button", { name: "Exécuter", exact: true }).first().click();
  await page.getByText("Run en échec", { exact: true }).waitFor();
  await page.getByText("1/2 élément(s) checkpointé(s)", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Reprendre", exact: true }).click();
  await page.getByText("Run terminé", { exact: true }).waitFor();
  await page.getByText("2/2 élément(s) checkpointé(s)", { exact: true }).waitFor();
  if (!failedSecondExperimentItem) throw new Error("Le scénario d'échec fournisseur n'a pas été exercé.");
  await page.locator('input[aria-label^="Note humaine sur 5 pour"]').first().fill("4.5");
  await page.getByRole("button", { name: "Enregistrer l'évaluation", exact: true }).first().click();
  await page.getByText("1 évaluation(s)", { exact: true }).waitFor();
  await page.locator("details.experiment-comparison").locator("summary").waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Expériences", exact: true }).click();
  await page.getByLabel("Projet des expériences").selectOption({ label: "Projet smoke" });
  await page.getByText("Expérience smoke", { exact: true }).waitFor();
  await page.getByText("Session clôturée", { exact: true }).waitFor();
  await page.getByText(/Dataset créé :/).waitFor();
  await page.getByLabel("Nom du nouveau projet").fill("Projet isolé");
  await page.getByRole("button", { name: "Créer un projet" }).click();
  await page.getByText("Aucune expérience dans ce projet.", { exact: true }).waitFor();
  await page.getByLabel("Projet des expériences").selectOption({ label: "Projet smoke" });
  await page.getByText("Expérience smoke", { exact: true }).waitFor();
  console.log("Experiment workspace smoke passed: explicit projects, experience lifecycle, session closure and project isolation.");

  await page.getByLabel("Titre de l'expérience").fill("Migration cible");
  await page.getByRole("button", { name: "Créer une expérience" }).click();
  await page.getByText("Migration cible", { exact: true }).waitFor();
  const migrationProjectId = await page.getByLabel("Projet des expériences").inputValue();
  const migrationFixture = await page.evaluate(async projectId => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("paillasse-browser");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const settings = await new Promise((resolve, reject) => {
        const request = db.transaction("settings", "readonly").objectStore("settings").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const productId = settings.find(item => String(item.key).startsWith("formal-experiments:"))?.productId;
      if (!productId) throw new Error("Produit de test introuvable dans les paramètres.");
      const fixture = {
        schemaVersion: 1, activeBranchId: "legacy-branch",
        branches: [{ id: "legacy-branch", name: "Historique smoke", parentBranchId: "main", turnIds: ["legacy-run"], sourceTurnId: null }],
        runs: [{ id: "legacy-run", branchId: "legacy-branch", sourceTurnId: null, userMessage: "Question historique", assistantMessage: "Réponse historique", trace: [], parameters: {} }]
      };
      await new Promise((resolve, reject) => {
        const transaction = db.transaction("settings", "readwrite");
        transaction.objectStore("settings").put({
          productId, key: "experiments:" + projectId, projectId, value: fixture,
          schemaVersion: 1, updatedAt: new Date().toISOString()
        });
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      return { productId, fixture };
    } finally { db.close(); }
  }, migrationProjectId);
  await page.getByRole("button", { name: "Analyser l'historique", exact: true }).click();
  await page.getByText(/1 branche\(s\), 1 exécution\(s\)/).waitFor();
  await page.getByLabel("Experience cible de la migration").selectOption({ label: "Migration cible" });
  await page.getByLabel("Statut de session pour legacy-branch").selectOption("closed");
  await page.getByLabel("Décision pour l'exécution legacy-run").selectOption("include");
  await page.getByRole("button", { name: "Construire et vérifier le plan", exact: true }).click();
  await page.getByText(/Plan valide : 3 commande\(s\)/).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Confirmer l'import atomique", exact: true }).click();
  await page.getByText("Import historique terminé. La source historique est restée intacte.", { exact: true }).waitFor();
  const migrationVerification = await page.evaluate(async ({ productId, projectId, fixture }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("paillasse-browser");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const settings = await new Promise((resolve, reject) => {
        const request = db.transaction("settings", "readonly").objectStore("settings").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const legacy = settings.find(item => item.productId === productId && item.key === "experiments:" + projectId);
      const formal = settings.find(item => item.productId === productId && item.key === "formal-experiments:" + projectId);
      return {
        sourceUnchanged: JSON.stringify(legacy?.value) === JSON.stringify(fixture),
        workSessionImported: formal?.value?.workSessions?.some(item => item.metadata?.migration?.legacyBranchId === "legacy-branch") || false,
        datasetImported: formal?.value?.datasetRevisions?.some(item => item.sourceWorkSessionId && item.items?.some(entry => entry.id === "legacy-run" || entry.id === "legacy-run:legacy-run")) || false
      };
    } finally { db.close(); }
  }, { productId: migrationFixture.productId, projectId: migrationProjectId, fixture: migrationFixture.fixture });
  if (!migrationVerification.sourceUnchanged || !migrationVerification.workSessionImported || !migrationVerification.datasetImported) {
    throw new Error("L'import historique n'a pas conservé la source ou créé les enregistrements formels attendus : " + JSON.stringify(migrationVerification));
  }
  console.log("Legacy migration smoke passed: explicit preview and decisions, atomic formal import, historical source unchanged.");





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

  console.log("Browser smoke passed: provider discovery, encrypted credential, chat history, private block document and Markdown export.");
  await context.close();
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
