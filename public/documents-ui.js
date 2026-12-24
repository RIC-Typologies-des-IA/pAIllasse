import { loadProductDocuments } from "./src/product-config.js";
import { get, put } from "./src/storage/indexeddb.js";

const byId = id => document.getElementById(id);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

export async function mountDocumentsUI({ productConfig, database, storageAvailable }) {
  const productId = productConfig.storage.productId;
  const storageKey = "product-documents:" + productId;
  const documents = await loadProductDocuments(productConfig);
  let overrides = {};
  let activeDocumentId = documents[0]?.id || null;
  let dirty = false;
  let writable = storageAvailable && !!database;
  let warning = null;

  const setStatus = (message, error = false) => {
    byId("document-status").textContent = message;
    byId("document-status").classList.toggle("error", error);
  };

  const currentDocument = () => documents.find(item => item.id === activeDocumentId) || null;
  const currentContent = item => overrides[item.id] ?? item.content;

  async function persist(nextOverrides = overrides, nextActiveDocumentId = activeDocumentId) {
    if (!writable) throw new Error("Le stockage local est indisponible : les documents sont en lecture seule.");
    await put(database, "settings", {
      id: storageKey,
      productId,
      overrides: nextOverrides,
      activeDocumentId: nextActiveDocumentId,
      updatedAt: new Date().toISOString()
    });
  }

  function render() {
    const select = byId("product-document-select");
    select.replaceChildren();
    for (const item of documents) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.title;
      select.append(option);
    }
    const item = currentDocument();
    select.value = item?.id || "";
    select.disabled = documents.length === 0;
    byId("document-title").textContent = item?.title || "Aucun document";
    byId("document-category").textContent = item?.category || "";
    byId("document-usage").textContent = item?.usage || "";
    byId("document-impact").textContent = item?.impact || "";
    byId("document-editor").value = item ? currentContent(item) : "";
    byId("document-editor").disabled = !item;
    byId("document-editor").readOnly = !item?.editable || !writable;
    byId("save-document").disabled = !item?.editable || !writable;
    byId("reset-document").disabled = !item || !Object.hasOwn(overrides, item.id) || !writable;
    if (!item) setStatus("Aucun document n'est déclaré par ce produit.", true);
    else if (warning) setStatus(warning, true);
    else if (!writable) setStatus("Lecture seule : le stockage local est indisponible.");
    else if (Object.hasOwn(overrides, item.id)) setStatus("Variante locale enregistrée. La ressource du produit reste inchangée.");
    else setStatus("Version fournie par le produit.");
  }

  byId("product-document-select").addEventListener("change", async event => {
    if (dirty && !window.confirm("Des modifications ne sont pas enregistrées. Les abandonner ?")) {
      event.target.value = activeDocumentId || "";
      return;
    }
    const nextActiveDocumentId = event.target.value || null;
    if (writable) {
      try {
        await persist(overrides, nextActiveDocumentId);
        activeDocumentId = nextActiveDocumentId;
        dirty = false;
        render();
      } catch (error) {
        event.target.value = activeDocumentId || "";
        setStatus(error.message, true);
      }
    } else {
      activeDocumentId = nextActiveDocumentId;
      dirty = false;
      render();
    }
  });

  byId("document-editor").addEventListener("input", () => {
    dirty = true;
    setStatus("Modifications non enregistrées.");
  });

  byId("save-document").addEventListener("click", async () => {
    const item = currentDocument();
    if (!item?.editable || !writable) return;
    const content = byId("document-editor").value;
    if (item.format === "json") {
      try { JSON.parse(content); }
      catch { setStatus("Le document doit rester un JSON valide.", true); return; }
    }
    const nextOverrides = { ...overrides };
    if (content === item.content) delete nextOverrides[item.id];
    else nextOverrides[item.id] = content;
    try {
      await persist(nextOverrides, activeDocumentId);
      overrides = nextOverrides;
      dirty = false;
      render();
      setStatus(Object.hasOwn(overrides, item.id)
        ? "Variante locale enregistrée. La ressource du produit n'a pas été modifiée."
        : "Le document utilise de nouveau la version du produit.");
    } catch (error) { setStatus(error.message, true); }
  });

  byId("reset-document").addEventListener("click", async () => {
    const item = currentDocument();
    if (!item || !Object.hasOwn(overrides, item.id)) return;
    if (!window.confirm("Abandonner la variante locale et restaurer la version du produit ?")) return;
    const nextOverrides = { ...overrides };
    delete nextOverrides[item.id];
    try {
      await persist(nextOverrides, activeDocumentId);
      overrides = nextOverrides;
      dirty = false;
      render();
      setStatus("Version du produit restaurée. La variante locale a été retirée.");
    } catch (error) { setStatus(error.message, true); }
  });

  if (writable) {
    const stored = await get(database, "settings", storageKey);
    if (isRecord(stored?.overrides)) {
      overrides = Object.fromEntries(Object.entries(stored.overrides).filter(([, value]) => typeof value === "string"));
      if (Object.keys(overrides).length !== Object.keys(stored.overrides).length) {
        warning = "Certaines variantes locales sont invalides ; elles ne sont pas écrasées automatiquement.";
        writable = false;
      }
    } else if (stored?.overrides !== undefined) {
      warning = "Le registre des variantes locales est invalide ; il n'est pas écrasé automatiquement.";
      writable = false;
    }
    if (documents.some(item => item.id === stored?.activeDocumentId)) activeDocumentId = stored.activeDocumentId;
  }

  render();
}
