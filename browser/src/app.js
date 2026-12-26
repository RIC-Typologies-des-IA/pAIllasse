import { loadProductConfiguration } from "./product-config.js";
import { initializeProductStorage } from "./storage/initialize.js";
import { renderChatWorkspace } from "./ui/chat-workspace.js";
import { renderPersonalDocumentsWorkspace } from "./ui/documents-workspace.js";
import { createPresentationWorkspaceControls } from "./collaboration/presentation-workspace.js";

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
    let currentWorkspace = null;
    let currentRoute = "/chat";
    const presentationControls = createPresentationWorkspaceControls({
      productId: product.id,
      getRoute: () => currentRoute,
      navigate: (route, options) => navigateTo(route, options)
    });
    const showChat = async () => {
      try {
        currentWorkspace = await renderChatWorkspace({
          root, product, storageState,
          onOpenDocuments: () => navigateTo("/documents"),
          presentationControls: presentationControls.element
        });
      } catch (error) {
        showError(error);
      }
    };
    const showDocuments = async () => {
      try {
        currentWorkspace = await renderPersonalDocumentsWorkspace({
          root, product, storageState,
          onBack: () => navigateTo("/chat"),
          presentationControls: presentationControls.element
        });
      } catch (error) {
        showError(error);
      }
    };
    async function navigateTo(route, { fromPresentation = false } = {}) {
      if (route !== "/chat" && route !== "/documents") return false;
      if (route === currentRoute) return true;
      if (currentWorkspace?.canLeave && !currentWorkspace.canLeave()) return false;
      if (route === "/documents") await showDocuments();
      else await showChat();
      currentRoute = route;
      if (!fromPresentation) presentationControls.publishNavigation(route);
      return true;
    }
    await showChat();
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      await navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" });
    }
  } catch (error) {
    showError(error);
  }
}

start();
