import { loadProductConfiguration } from "./product-config.js";
import { initializeProductStorage } from "./storage/initialize.js";

const root = document.querySelector("#app");
let applicationDatabase = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(error) {
  const panel = element("section", "startup-error");
  panel.setAttribute("role", "alert");
  panel.append(
    element("h1", "", "Impossible de charger cet environnement"),
    element("p", "", error?.message || "La configuration produit est invalide.")
  );
  root.replaceChildren(panel);
}

function renderProduct(product, storageState) {
  document.documentElement.lang = product.identity.locale;
  document.title = product.identity.subtitle
    ? product.identity.title + " · " + product.identity.subtitle
    : product.identity.title;

  const header = element("header", "topbar");
  const brand = element("div", "brand");
  const logo = element("img", "ric-logo");
  logo.src = "./ric-logo.png";
  logo.alt = "Réseau Intelligence de la Complexité";
  logo.width = 74;
  logo.height = 79;
  const brandText = element("div", "brand-text");
  brandText.append(
    element("div", "brand-copy", product.identity.title),
    element("p", "brand-subtitle", product.identity.subtitle)
  );
  brand.append(logo, brandText);
  header.append(brand, element("span", "platform-label", "pAIllasse · Lab IA du RIC"));

  const main = element("main", "main-content");
  main.append(
    element("p", "eyebrow", "Environnement expérimental"),
    element("h1", "", product.identity.title),
    element("p", "lead", product.identity.description)
  );
  if (product.content?.welcome) main.append(element("p", "welcome", product.content.welcome));

  const list = element("ul", "capability-list");
  const labels = [
    ["llm", "Génération par modèle de langage"],
    ["transcription", "Transcription"],
    ["scoring", "Scoring configurable"]
  ];
  for (const [id, label] of labels) {
    if (!product.capabilities.inference.includes(id)) continue;
    list.append(element("li", "", label));
  }
  for (const [key, label] of [
    ["experiments", "Expérimentations et variantes"],
    ["workflows", "Workflows configurables"],
    ["collaboration", "Collaboration"],
    ["annotations", "Commentaires et annotations"]
  ]) {
    if (product.capabilities[key]) list.append(element("li", "", label));
  }
  const section = element("section", "capabilities");
  section.append(element("h2", "", "Capacités activées"), list);
  main.append(section);
  const storageStatus = element("section", "storage-status");
  const recovery = storageState?.recovery || { status: "error", message: "État du stockage indisponible." };
  const statusMessages = {
    "not-required": ["ready", "Stockage local pAIllasse initialisé pour ce produit."],
    "not-found": ["info", "Aucune base historique ICARE n'a été trouvée sur cette origine. La base pAIllasse est prête ; les sauvegardes externes ne sont pas encore raccordées."],
    "already-migrated": ["ready", "Les données historiques ICARE ont déjà été reprises dans le stockage pAIllasse."],
    "migrated": ["ready", "Reprise terminée : " + (recovery.counts.projects || 0) + " projet(s), " + (recovery.counts.turns || 0) + " tour(s) et " + (recovery.counts.settings || 0) + " paramètre(s)."],
    "error": ["warning", "La reprise automatique n'a pas abouti. La base historique n'a pas été modifiée. " + (recovery.message || "Rechargez après correction.")]
  };
  const [statusKind, statusText] = statusMessages[recovery.status] || statusMessages.error;
  storageStatus.dataset.state = statusKind;
  storageStatus.setAttribute("role", statusKind === "warning" ? "alert" : "status");
  storageStatus.append(element("strong", "", "Stockage local"), element("p", "", statusText));
  main.append(storageStatus);

  const footer = element("footer", "footer");
  footer.append(element("p", "", "Une plateforme du Laboratoire IA du Réseau Intelligence de la Complexité."));
  root.replaceChildren(header, main, footer);
}

async function start() {
  const query = new URLSearchParams(location.search);
  const productReference = query.get("product") || "./product.json";
  try {
    const product = await loadProductConfiguration(productReference, {
      baseUrl: location.href,
      allowedOrigins: [location.origin]
    });
    const storageState = await initializeProductStorage({ product });
    applicationDatabase = storageState.db;
    renderProduct(product, storageState);
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      await navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" });
    }
  } catch (error) {
    showError(error);
  }
}

start();
