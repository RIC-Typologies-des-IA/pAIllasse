import { loadProductConfiguration } from "./product-config.js";
import { initializeProductStorage } from "./storage/initialize.js";
import { renderChatWorkspace } from "./ui/chat-workspace.js";
import { renderPersonalDocumentsWorkspace } from "./ui/documents-workspace.js";
import { renderExperimentsWorkspace } from "./ui/experiments-workspace.js";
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
    const views = new Map();
    const handles = new Map();
    let navigationQueue = Promise.resolve();
    const presentationControls = createPresentationWorkspaceControls({
      productId: product.id,
      getRoute: () => currentRoute,
      navigate: (route, options) => navigateTo(route, options)
    });

    function attachPresentationControls() {
      const navigation = root.querySelector(".topbar-navigation");
      if (navigation && !navigation.contains(presentationControls.element)) {
        navigation.append(presentationControls.element);
      }
    }

    const showChat = async () => {
      try {
        currentWorkspace = await renderChatWorkspace({
          root, product, storageState,
          onOpenDocuments: () => navigateTo("/documents"),
          onOpenExperiments: () => navigateTo("/experiments"),
          presentationControls: presentationControls.element
        });
        views.set("/chat", [...root.childNodes]);
        handles.set("/chat", currentWorkspace);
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
        views.set("/documents", [...root.childNodes]);
        handles.set("/documents", currentWorkspace);
      } catch (error) {
        showError(error);
      }
    };

    const showExperiments = async () => {
      try {
        currentWorkspace = await renderExperimentsWorkspace({
          root, product, storageState,
          onBack: () => navigateTo("/chat")
        });
        views.set("/experiments", [...root.childNodes]);
        handles.set("/experiments", currentWorkspace);
      } catch (error) {
        showError(error);
      }
    };

    function navigateTo(route, options = {}) {
      const operation = navigationQueue.then(() => performNavigation(route, options));
      navigationQueue = operation.catch(() => {});
      return operation;
    }

    async function performNavigation(route, { fromPresentation = false } = {}) {
      if (route !== "/chat" && route !== "/documents" && route !== "/experiments") return false;
      if (route === "/experiments" && fromPresentation) return false;
      if (route === currentRoute) return true;
      if (currentWorkspace?.canSuspend && !currentWorkspace.canSuspend()) {
        return false;
      }

      views.set(currentRoute, [...root.childNodes]);
      handles.set(currentRoute, currentWorkspace);
      if (views.has(route)) {
        root.replaceChildren(...views.get(route));
        currentWorkspace = handles.get(route);
      } else if (route === "/documents") {
        await showDocuments();
      } else if (route === "/experiments") {
        await showExperiments();
      } else {
        await showChat();
      }
      currentRoute = route;
      attachPresentationControls();
      if (!fromPresentation && route !== "/experiments") presentationControls.publishNavigation(route);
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
