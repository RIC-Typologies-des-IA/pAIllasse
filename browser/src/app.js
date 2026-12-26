import { loadProductConfiguration } from "./product-config.js";
import { initializeProductStorage } from "./storage/initialize.js";
import { renderChatWorkspace } from "./ui/chat-workspace.js";
import { renderPersonalDocumentsWorkspace } from "./ui/documents-workspace.js";
import { renderProjectsWorkspace } from "./ui/projects-workspace.js";

const root = document.querySelector("#app");

function showError(error) {
  const panel = document.createElement("section");
  panel.className = "startup-error";
  panel.setAttribute("role", "alert");
  const heading = document.createElement("h1");
  heading.textContent = "Impossible de charger cet environnement";
  const message = document.createElement("p");
  message.textContent = error?.message || "La configuration produit est invalide.";
  panel.append(heading, message);
  root.replaceChildren(panel);
}

async function start() {
  const query = new URLSearchParams(location.search);
  const productReference = query.get("product") || "./product.json";
  try {
    const product = await loadProductConfiguration(productReference, {
      baseUrl: location.href,
      allowedOrigins: [location.origin]
    });
    document.documentElement.lang = product.identity.locale;
    document.title = product.identity.title + " · " + (product.identity.subtitle || "Laboratoire IA du RIC");
    const storageState = await initializeProductStorage({ product });
    const showProjects = async () => {
      try {
        await renderProjectsWorkspace({ root, product, storageState, onBack: showChat });
      } catch (error) {
        showError(error);
      }
    };
    const showChat = async (documentContext = null) => {
      try {
        await renderChatWorkspace({
          root, product, storageState, onOpenDocuments: showDocuments, onOpenProjects: showProjects, initialDocumentContext: documentContext
        });
      } catch (error) {
        showError(error);
      }
    };
    const showDocuments = async () => {
      try {
        await renderPersonalDocumentsWorkspace({
          root, product, storageState, onBack: showChat,
          onSendSelectionToChat: showChat
        });
      } catch (error) {
        showError(error);
      }
    };
    await showChat();
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      await navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" });
    }
  } catch (error) {
    showError(error);
  }
}

start();
