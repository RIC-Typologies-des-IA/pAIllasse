import { loadProductConfig } from "./src/product-config.js";

const byId = id => document.getElementById(id);

async function start() {
  byId("runtime-version").textContent = window.PAILLASSE_VERSION ? `v${window.PAILLASSE_VERSION}` : "";
  try {
    const product = await loadProductConfig({ runtimeVersion: window.PAILLASSE_VERSION || "0.1.0" });
    document.title = `${product.product.name} — Laboratoire IA du RIC`;
    byId("product-name").textContent = product.product.name;
    byId("product-tagline").textContent = product.product.tagline || product.product.description;
    byId("product-description").textContent = product.product.description;
    byId("runtime-status").textContent = `Configuration « ${product.product.id} » chargée et validée.`;
    document.documentElement.dataset.product = product.product.id;
  } catch (error) {
    byId("runtime-status").textContent = error.message;
    byId("runtime-status").classList.add("error");
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" })
      .catch(error => console.warn("Enregistrement du service worker impossible :", error));
  }
}

start();
