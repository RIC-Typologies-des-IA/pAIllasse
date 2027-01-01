import { createServer } from "node:http";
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

const relayEvents = [];
const relayConnections = new Set();

function safeRelaySend(socket, payload) {
  try { socket.send(JSON.stringify(payload)); } catch {}
}

function matchesFilter(event, filter) {
  if (Array.isArray(filter.kinds) && !filter.kinds.includes(event.kind)) return false;
  if (Number.isSafeInteger(filter.since) && event.created_at < filter.since) return false;
  const topics = filter["#d"];
  if (Array.isArray(topics) &&
      !event.tags.some(tag => Array.isArray(tag) && tag[0] === "d" && topics.includes(tag[1]))) return false;
  return true;
}

async function installNostrRelay(context) {
  await context.routeWebSocket(/^wss:\/\/relay\.example\/?$/, socket => {
    const connection = { socket, subscriptions: new Map() };
    relayConnections.add(connection);
    socket.onMessage(raw => {
      let message;
      try { message = JSON.parse(typeof raw === "string" ? raw : raw.toString()); }
      catch { return; }
      if (!Array.isArray(message)) return;
      if (message[0] === "REQ" && typeof message[1] === "string") {
        const filters = message.slice(2).filter(filter => filter && typeof filter === "object");
        connection.subscriptions.set(message[1], filters);
        for (const event of relayEvents) {
          if (filters.some(filter => matchesFilter(event, filter))) {
            safeRelaySend(socket, ["EVENT", message[1], event]);
          }
        }
        safeRelaySend(socket, ["EOSE", message[1]]);
      } else if (message[0] === "EVENT" && message[1]?.id) {
        const event = message[1];
        relayEvents.push(event);
        for (const subscriber of relayConnections) {
          for (const [subscriptionId, filters] of subscriber.subscriptions) {
            if (filters.some(filter => matchesFilter(event, filter))) {
              safeRelaySend(subscriber.socket, ["EVENT", subscriptionId, event]);
            }
          }
        }
        safeRelaySend(socket, ["OK", event.id, true, "accepted by deterministic test relay"]);
      } else if (message[0] === "CLOSE" && typeof message[1] === "string") {
        connection.subscriptions.delete(message[1]);
      }
    });
    socket.onClose(() => relayConnections.delete(connection));
  });
}

async function waitFor(predicate, message, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(message);
}

let browser;
let ownerContext;
let presenterContext;
let serverAddress;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  serverAddress = server.address();
  const origin = "http://127.0.0.1:" + serverAddress.port;
  browser = await chromium.launch({
    headless: true,
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns"]
  });
  ownerContext = await browser.newContext();
  presenterContext = await browser.newContext();
  await Promise.all([installNostrRelay(ownerContext), installNostrRelay(presenterContext)]);

  const ownerPage = await ownerContext.newPage();
  const presenterPage = await presenterContext.newPage();
  const errors = [];
  const pageErrorHandlers = new Map();
  for (const page of [ownerPage, presenterPage]) {
    await page.addInitScript(() => {
      const originalSend = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        try { return originalSend.call(this, data); }
        catch (error) {
          console.error("WS_SEND_FAIL", this.url, this.readyState, String(data).slice(0, 240), new Error().stack, error.message);
          throw error;
        }
      };
    });
    page.on("console", message => {
      if (message.type() === "error" && message.text().includes("WS_SEND_FAIL")) errors.push(message.text());
    });
    const handler = error => errors.push(error.stack || error.message);
    pageErrorHandlers.set(page, handler);
    page.on("pageerror", handler);
  }

  await Promise.all([
    ownerPage.goto(origin + "/", { waitUntil: "networkidle" }),
    presenterPage.goto(origin + "/", { waitUntil: "networkidle" })
  ]);
  await Promise.all([
    ownerPage.getByRole("button", { name: "Projets", exact: true }).click(),
    presenterPage.getByRole("button", { name: "Projets", exact: true }).click()
  ]);
  await Promise.all([
    ownerPage.getByRole("heading", { name: "Mes projets", exact: true }).waitFor(),
    presenterPage.getByRole("heading", { name: "Mes projets", exact: true }).waitFor()
  ]);

  const presenterPublicKey = await presenterPage.evaluate(async () => {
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
  if (!presenterPublicKey) throw new Error("La seconde BrowserContext n'a pas créé son identité participante.");

  await ownerPage.getByRole("textbox", { name: "Nom du projet" }).fill("Présentation multi-contexte");
  await ownerPage.getByRole("textbox", { name: "Description du projet" }).fill("Vérification WebRTC entre deux BrowserContexts indépendants.");
  await ownerPage.getByRole("textbox", { name: "Relais Nostr sécurisés" }).fill("wss://relay.example");
  await ownerPage.getByRole("button", { name: "Créer le projet" }).click();
  await ownerPage.getByRole("heading", { name: "Présentation multi-contexte", exact: true }).waitFor();
  await ownerPage.getByRole("textbox", { name: "Clé publique du participant" }).fill(JSON.stringify(presenterPublicKey));
  await ownerPage.locator('select[aria-label="Rôle du participant"]').selectOption("presenter");
  await ownerPage.getByRole("button", { name: "Générer le paquet d'invitation" }).click();
  await waitFor(async () => Boolean(await ownerPage.getByRole("textbox", { name: "Paquet d'invitation", exact: true }).inputValue()),
    "Le paquet d'invitation signé n'a pas été créé.");
  const packageText = await ownerPage.getByRole("textbox", { name: "Paquet d'invitation", exact: true }).inputValue();
  const sharePackage = JSON.parse(packageText);
  if (sharePackage.accessGrant.roleId !== "presenter" ||
      !sharePackage.accessGrant.permissions.includes("present") ||
      sharePackage.accessGrant.permissions.includes("write")) {
    throw new Error("Le grant du présentateur n'est pas isolé des permissions d'écriture.");
  }

  await ownerPage.getByRole("button", { name: "Ouvrir la salle avec ce lien" }).click();
  await ownerPage.getByRole("heading", { name: "Documents du projet", exact: true }).waitFor();
  await presenterPage.getByRole("textbox", { name: "Paquet d'invitation et grant" }).fill(packageText);
  await presenterPage.getByRole("button", { name: "Vérifier et rejoindre" }).click();
  try {
    await presenterPage.getByRole("heading", { name: "Documents du projet", exact: true }).waitFor({ timeout: 10000 });
  } catch (error) {
    const status = await presenterPage.locator(".project-status").textContent().catch(() => "statut absent");
    const visible = await presenterPage.locator("#app").innerText().catch(() => "application absente");
    throw new Error("Le second navigateur n'a pas ouvert la salle : " + status + "\\n" + visible + "\\n" + error.message);
  }

  const ownerOpenMain = ownerPage.locator(".project-library-item").filter({ hasText: "Présentation multi-contexte" })
    .getByRole("button", { name: "Ouvrir", exact: true });
  const presenterOpenMain = presenterPage.locator(".project-library-item").filter({ hasText: "Présentation multi-contexte" })
    .getByRole("button", { name: "Ouvrir", exact: true });
  await Promise.all([
    ownerOpenMain.waitFor({ state: "visible" }),
    presenterOpenMain.waitFor({ state: "visible" })
  ]);
  await Promise.all([ownerOpenMain.click(), presenterOpenMain.click()]);
  await Promise.all([
    ownerPage.getByRole("heading", { name: "Présentation du projet", exact: true }).waitFor(),
    presenterPage.getByRole("heading", { name: "Présentation du projet", exact: true }).waitFor()
  ]);

  await waitFor(async () => {
    const ownerStatus = await ownerPage.locator(".project-peer-status").textContent();
    const presenterStatus = await presenterPage.locator(".project-peer-status").textContent();
    return ownerStatus?.includes("1") && presenterStatus?.includes("1");
  }, "Les deux salles documentaires n'ont pas établi leur connexion WebRTC.");
  const addBlock = ownerPage.getByRole("button", { name: "+ Ajouter un bloc", exact: true });
  for (let index = 0; index < 20; index++) await addBlock.click();
  await waitFor(async () => await presenterPage.locator(".project-rich-block").count() >= 21,
    "Les blocs de contenu supplémentaires ne se sont pas synchronisés.");
  await ownerPage.getByRole("button", { name: "Démarrer la présentation" }).click();
  await presenterPage.getByRole("button", { name: "Rejoindre la présentation" }).click();
  await presenterPage.getByRole("button", { name: "Suivre", exact: true }).waitFor({ timeout: 30000 });
  await presenterPage.getByRole("button", { name: "Suivre", exact: true }).click();

  const peerSelect = ownerPage.locator(".project-presentation-peer-select");
  try {
    await waitFor(async () => await peerSelect.locator("option").count() === 1,
      "Le présentateur distant autorisé n'apparaît pas dans la liste des pairs.");
  } catch {
    const peers = await peerSelect.evaluate(select => ({ hidden: select.hidden, options: [...select.options].map(option => option.value) }));
    const ownerPresentation = await ownerPage.locator(".project-presentation-status").textContent();
    const ownerStatus = await ownerPage.locator(".project-status").textContent();
    const presenterStatus = await presenterPage.locator(".project-status").textContent();
    throw new Error("Pairs présentateurs absents : " + JSON.stringify({ peers, ownerPresentation, ownerStatus, presenterStatus }));
  }
  const peerId = await peerSelect.locator("option").first().getAttribute("value");
  await peerSelect.selectOption(peerId);
  await ownerPage.getByRole("button", { name: "Inviter comme co-présentateur" }).click();
  await presenterPage.getByRole("button", { name: "Accepter la co-présentation" }).waitFor({ timeout: 10000 });
  await presenterPage.getByRole("button", { name: "Accepter la co-présentation" }).click();
  await waitFor(async () => {
    const value = await presenterPage.locator(".project-presentation-status").textContent();
    return (value?.match(/Présentateurs :/g) || []).length === 1 && value.includes(",");
  }, "La co-présentation n'a pas été acceptée et propagée.");

  await ownerPage.getByRole("button", { name: "Donner la main" }).click();
  await presenterPage.getByRole("button", { name: "Accepter la main" }).waitFor({ timeout: 10000 });
  await presenterPage.getByRole("button", { name: "Accepter la main" }).click();
  await waitFor(async () => {
    const value = await presenterPage.locator(".project-presentation-status").textContent();
    return value?.includes("séquence 2:0");
  }, "Le transfert de main n'a pas incrémenté l'epoch.");

  await presenterPage.locator(".project-detail").evaluate(node => {
    node.scrollTop = 240;
    node.dispatchEvent(new Event("scroll"));
  });
  await waitFor(async () => {
    const value = await ownerPage.locator(".project-presentation-status").textContent();
    return value?.includes("séquence 2:1");
  }, "La commande de défilement du nouveau présentateur n'a pas été séquencée.");

  await presenterPage.getByRole("button", { name: "Terminer la présentation" }).click();
  await waitFor(async () => {
    const [ownerStatus, presenterStatus] = await Promise.all([
      ownerPage.locator(".project-presentation-status").textContent(),
      presenterPage.locator(".project-presentation-status").textContent()
    ]);
    return ownerStatus === "Aucune présentation active." &&
      presenterStatus === "Aucune présentation active.";
  }, "La fin de session n'a pas été propagée aux deux contextes.");

  if (errors.length) {
    const bundle = (await readFile(path.join(root, "app.bundle.js"), "utf8")).split("\n");
    console.error("Bundle source around WebSocket.send:", bundle[11]?.slice(75800, 76400));
    throw new Error("Erreurs navigateur : " + errors.join(" | "));
  }
  console.log("Project presentation browser smoke passed: two independent BrowserContexts, real WebRTC DataChannels, isolated Nostr scopes, signed presenter grant, co-presentation, accepted handoff, sequenced scroll command and session end.");

  // The assertions above cover the complete user-visible lifecycle. Detach the
  // page-error probes before intentionally tearing down the browser contexts;
  // transport libraries may still be draining in-flight relay publications.
  for (const [page, handler] of pageErrorHandlers) page.off("pageerror", handler);

  await Promise.all([
    ownerPage.getByRole("button", { name: "Chat", exact: true }).click(),
    presenterPage.getByRole("button", { name: "Chat", exact: true }).click()
  ]);
} finally {
  await presenterContext?.close();
  await ownerContext?.close();
  await browser?.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
}
