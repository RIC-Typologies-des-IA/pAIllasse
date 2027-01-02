import { loadProductConfiguration } from "./product-config.js";
import { initializeProductStorage } from "./storage/initialize.js";
import { renderChatWorkspace } from "./ui/chat-workspace.js";
import { renderPersonalDocumentsWorkspace } from "./ui/documents-workspace.js";
import { renderProjectsWorkspace } from "./ui/projects-workspace.js";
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
    const storageState = await initializeProductStorage({
      product,
      productExtension: globalThis.PAILLASSE_PRODUCT_EXTENSION || null
    });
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

    const showChat = async (documentContext = null) => {
      try {
        currentWorkspace = await renderChatWorkspace({
          root, product, storageState,
          onOpenDocuments: () => navigateTo("/documents"),
          onOpenProjects: () => navigateTo("/projects"),
          onOpenExperiments: () => navigateTo("/experiments"),
          presentationControls: presentationControls.element,
          initialDocumentContext: documentContext
        });
        views.set("/chat", [...root.childNodes]);
        handles.set("/chat", currentWorkspace);
      } catch (error) {
        showError(error);
      }
    };

    const showProjects = async () => {
      try {
        currentWorkspace = await renderProjectsWorkspace({
          root, product, storageState,
          onBack: context => navigateTo("/chat", context ? { documentContext: context } : {})
        });
        handles.set("/projects", currentWorkspace);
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
      } catch (error) {
        showError(error);
      }
    };

    const showDocuments = async () => {
      try {
        currentWorkspace = await renderPersonalDocumentsWorkspace({
          root, product, storageState,
          onBack: () => navigateTo("/chat"),
          presentationControls: presentationControls.element,
          onSendSelectionToChat: context => navigateTo("/chat", { documentContext: context })
        });
        views.set("/documents", [...root.childNodes]);
        handles.set("/documents", currentWorkspace);
      } catch (error) {
        showError(error);
      }
    };

    function navigateTo(route, options = {}) {
      const operation = navigationQueue.then(() => performNavigation(route, options));
      navigationQueue = operation.catch(() => {});
      return operation;
    }

    async function performNavigation(route, { fromPresentation = false, documentContext = null } = {}) {
      if (route !== "/chat" && route !== "/documents" && route !== "/projects" && route !== "/experiments") return false;
      if (route === "/experiments" && fromPresentation) return false;
      if (route === currentRoute) {
        if (fromPresentation && views.has(route)) {
          root.replaceChildren(...views.get(route));
          currentWorkspace = handles.get(route);
          attachPresentationControls();
        }
        return true;
      }
      // Presentation navigation swaps retained workspace views; it must never strand
      // a participant on the presented route instead of restoring unsaved local work.
      if (!fromPresentation && currentWorkspace?.canSuspend && !currentWorkspace.canSuspend()) {
        return false;
      }

      if (currentRoute === "/projects" || currentRoute === "/experiments") {
        await currentWorkspace?.dispose?.();
        handles.delete(currentRoute);
      } else {
        views.set(currentRoute, [...root.childNodes]);
        handles.set(currentRoute, currentWorkspace);
      }
      if (route !== "/projects" && route !== "/experiments" && views.has(route) && !(route === "/chat" && documentContext)) {
        root.replaceChildren(...views.get(route));
        currentWorkspace = handles.get(route);
      } else if (route === "/documents") {
        await showDocuments();
      } else if (route === "/projects") {
        await showProjects();
      } else if (route === "/experiments") {
        await showExperiments();
      } else {
        await showChat(documentContext);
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
