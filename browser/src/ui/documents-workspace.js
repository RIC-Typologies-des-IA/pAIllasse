import { createLocalParticipantIdentity } from "../collaboration/identity-vault.js";
import { createBlock, applyBlockTransaction, assertBlockDocument, serializeBlockDocument } from "../documents/block-model.js";
import {
  createPersonalBlockDocument, listPersonalBlockDocuments, loadPersonalBlockDocument,
  savePersonalBlockDocument, deletePersonalBlockDocument
} from "../documents/repository.js";

const element = (tag, className = "", text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const button = (label, className, action) => {
  const node = element("button", className, label);
  node.type = "button";
  if (action) node.addEventListener("click", action);
  return node;
};

const BLOCK_LABELS = {
  paragraph: "Paragraphe", heading: "Titre", quote: "Citation",
  code: "Code", "list-item": "Élément de liste", divider: "Séparateur", table: "Tableau"
};

export async function renderPersonalDocumentsWorkspace({ root, product, storageState, onBack, presentationControls }) {
  const database = storageState.db;
  const productId = product.id;
  const identity = await createLocalParticipantIdentity(database, productId);
  const ownerId = identity.id;
  let documents = await listPersonalBlockDocuments(database, productId, ownerId);
  let activeDocument = null;
  let documentState = null;
  let persistedRevision = 0;
  let dirty = false;
  let saving = false;

  const topbar = element("header", "topbar");
  const brand = element("div", "brand");
  const logo = element("img", "ric-logo");
  logo.src = "./ric-logo.png";
  logo.alt = "Réseau Intelligence de la Complexité";
  logo.width = 58;
  logo.height = 62;
  const brandText = element("div", "brand-text");
  brandText.append(element("div", "brand-copy", product.identity.title), element("p", "brand-subtitle", product.presentation?.laboratoryTitle || "Laboratoire IA du RIC"));
  brand.append(logo, brandText);
  const nav = element("nav", "topbar-navigation");
  nav.setAttribute("aria-label", "Espaces de travail");
  nav.append(button(product.presentation?.navigation?.home || "Chat", "button button-secondary", () => onBack?.()));
  if (presentationControls) nav.append(presentationControls);
  topbar.append(brand, nav, element("span", "platform-label", "pAIllasse · Mes documents"));

  const workspace = element("div", "documents-workspace");
  const sidebar = element("aside", "documents-sidebar");
  const sidebarHeader = element("div", "documents-sidebar-header");
  sidebarHeader.append(element("h2", "", "Mes documents"));
  sidebarHeader.append(button("+ Nouveau", "button button-primary button-small", () => createDocument()));
  const documentList = element("nav", "documents-list");
  documentList.setAttribute("aria-label", "Documents personnels");
  sidebar.append(sidebarHeader, documentList);

  const main = element("section", "documents-main");
  const mainHeader = element("div", "documents-main-header");
  const titleInput = element("input", "document-title-input");
  titleInput.type = "text";
  titleInput.maxLength = 200;
  titleInput.placeholder = "Titre du document";
  titleInput.setAttribute("aria-label", "Titre du document");
  const actions = element("div", "documents-actions");
  const status = element("p", "documents-status", "Documents privés, enregistrés sur cet appareil.");
  const saveButton = button("Enregistrer", "button button-primary", () => saveCurrent());
  saveButton.disabled = true;
  const exportButton = button("Exporter Markdown", "button button-secondary", () => exportCurrent());
  exportButton.disabled = true;
  const deleteButton = button("Supprimer", "button button-danger", () => deleteCurrent());
  deleteButton.disabled = true;
  actions.append(status, saveButton, exportButton, deleteButton);
  mainHeader.append(titleInput, actions);

  const toolbar = element("div", "block-toolbar");
  const editor = element("div", "block-editor");
  const empty = element("div", "documents-empty");
  empty.append(element("h1", "", "Vos documents personnels"), element("p", "", "Créez un document structuré en blocs. Il reste privé et local à cet appareil."));
  main.append(mainHeader, toolbar, editor);
  workspace.append(sidebar, main);
  root.replaceChildren(topbar, workspace);

  function setStatus(message, kind = "") {
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function leaveCurrent() {
    if (saving) return false;
    if (dirty && !globalThis.confirm("Ce document contient des modifications non enregistrées. Les abandonner ?")) return false;
    return true;
  }

  function setDirty(value = true) {
    dirty = value;
    saveButton.disabled = saving || !dirty || !documentState;
    if (dirty) setStatus("Modifications non enregistrées.", "warning");
  }

  async function refreshList() {
    documents = await listPersonalBlockDocuments(database, productId, ownerId);
    documentList.replaceChildren();
    if (!documents.length) {
      documentList.append(element("p", "documents-list-empty", "Aucun document personnel."));
      return;
    }
    for (const record of documents) {
      documentList.append(button(record.title || "Sans titre", "document-list-item" + (record.id === activeDocument?.id ? " is-active" : ""), () => openDocument(record.id)));
    }
  }

  function updateTitle() {
    if (!documentState) return;
    documentState = { ...documentState, title: titleInput.value };
    assertBlockDocument(documentState);
    setDirty(true);
  }

  function applyBlockOperations(operations) {
    if (!documentState) return;
    try {
      documentState = applyBlockTransaction(documentState, {
        expectedRevision: documentState.revision,
        operations
      });
      setDirty(true);
      renderEditor();
    } catch (error) {
      setStatus(error?.message || "Modification du bloc impossible.", "error");
    }
  }

  function renderToolbar() {
    toolbar.replaceChildren();
    const definitions = [
      ["paragraph", "Paragraphe", () => createBlock("paragraph")],
      ["heading", "Titre", () => createBlock("heading", { attrs: { level: 2 } })],
      ["quote", "Citation", () => createBlock("quote")],
      ["code", "Code", () => createBlock("code", { attrs: { language: "" } })],
      ["list-item", "Liste", () => createBlock("list-item", { attrs: { ordered: false } })],
      ["divider", "Séparateur", () => createBlock("divider")],
      ["table", "Tableau", () => createBlock("table")]
    ];
    for (const [type, label, factory] of definitions) {
      const control = button("+ " + label, "button button-secondary button-small", () => {
        if (!documentState) return;
        applyBlockOperations([{ type: "insert", index: documentState.blocks.length, block: factory() }]);
      });
      control.disabled = !documentState;
      control.dataset.blockType = type;
      toolbar.append(control);
    }
  }

  function renderEditor() {
    editor.replaceChildren();
    titleInput.disabled = !documentState;
    if (!documentState) {
      editor.append(empty);
      toolbar.replaceChildren();
      return;
    }
    titleInput.value = documentState.title;
    renderToolbar();
    if (!documentState.blocks.length) {
      editor.append(element("p", "block-editor-empty", "Ce document est vide. Ajoutez un bloc pour commencer."));
      return;
    }
    documentState.blocks.forEach((block, index) => {
      const card = element("article", "document-block");
      const header = element("div", "document-block-header");
      header.append(element("span", "document-block-type", BLOCK_LABELS[block.type]));
      const controls = element("div", "document-block-controls");
      controls.append(button("↑", "block-control", () => {
        if (index > 0) applyBlockOperations([{ type: "move", blockId: block.id, index: index - 1 }]);
      }));
      controls.append(button("↓", "block-control", () => {
        if (index < documentState.blocks.length - 1) applyBlockOperations([{ type: "move", blockId: block.id, index: index + 1 }]);
      }));
      controls.append(button("Supprimer", "block-control block-delete", () => {
        applyBlockOperations([{ type: "delete", blockId: block.id }]);
      }));
      header.append(controls);
      card.append(header);

      if (block.type === "divider") {
        card.append(element("hr", "document-divider"));
      } else if (block.type === "table") {
        const table = element("div", "block-table");
        block.rows.forEach((row, rowIndex) => {
          const line = element("div", "block-table-row");
          row.forEach((cell, cellIndex) => {
            const input = element("input", "block-table-cell");
            input.type = "text";
            input.value = cell;
            input.setAttribute("aria-label", "Ligne " + (rowIndex + 1) + ", cellule " + (cellIndex + 1));
            input.addEventListener("input", () => {
              const rows = documentState.blocks.find(item => item.id === block.id).rows.map(cells => [...cells]);
              rows[rowIndex][cellIndex] = input.value;
              documentState = applyBlockTransaction(documentState, {
                expectedRevision: documentState.revision,
                operations: [{ type: "update", blockId: block.id, patch: { rows } }]
              });
              setDirty(true);
            });
            line.append(input);
          });
          table.append(line);
        });
        table.append(button("+ Ajouter une ligne", "button button-secondary button-small", () => {
          const currentRows = documentState.blocks.find(item => item.id === block.id).rows;
          const rows = currentRows.map(row => [...row]);
          rows.push(rows[0].map(() => ""));
          applyBlockOperations([{ type: "update", blockId: block.id, patch: { rows } }]);
        }));
        card.append(table);
      } else {
        const textarea = element("textarea", "block-textarea");
        textarea.value = block.text;
        textarea.rows = block.type === "heading" ? 2 : block.type === "code" ? 6 : 3;
        textarea.setAttribute("aria-label", BLOCK_LABELS[block.type]);
        textarea.addEventListener("input", () => {
          documentState = applyBlockTransaction(documentState, {
            expectedRevision: documentState.revision,
            operations: [{ type: "update", blockId: block.id, patch: { text: textarea.value } }]
          });
          setDirty(true);
        });
        card.append(textarea);
        if (block.type === "heading") {
          const level = element("select", "block-attribute");
          for (let value = 1; value <= 6; value++) {
            const option = element("option", "", "Titre " + value);
            option.value = String(value);
            level.append(option);
          }
          level.value = String(block.attrs.level);
          level.addEventListener("change", () => applyBlockOperations([{
            type: "update", blockId: block.id, patch: { attrs: { ...block.attrs, level: Number(level.value) } }
          }]));
          card.append(level);
        } else if (block.type === "list-item") {
          const orderedLabel = element("label", "block-attribute-label");
          const ordered = element("input");
          ordered.type = "checkbox";
          ordered.checked = block.attrs.ordered;
          ordered.addEventListener("change", () => applyBlockOperations([{
            type: "update", blockId: block.id, patch: { attrs: { ...block.attrs, ordered: ordered.checked } }
          }]));
          orderedLabel.append(ordered, element("span", "", "Liste numérotée"));
          card.append(orderedLabel);
        } else if (block.type === "code") {
          const language = element("input", "block-attribute");
          language.type = "text";
          language.placeholder = "Langage (facultatif)";
          language.value = block.attrs.language || "";
          language.addEventListener("change", () => applyBlockOperations([{
            type: "update", blockId: block.id, patch: { attrs: { ...block.attrs, language: language.value } }
          }]));
          card.append(language);
        }
      }
      editor.append(card);
    });
  }

  async function openDocument(id, { confirmLeave = true } = {}) {
    if (confirmLeave && !leaveCurrent()) return;
    try {
      const loaded = await loadPersonalBlockDocument(database, productId, ownerId, id);
      if (!loaded) return;
      activeDocument = { id };
      documentState = loaded.document;
      persistedRevision = loaded.revision;
      dirty = false;
      titleInput.value = documentState.title;
      saveButton.disabled = true;
      exportButton.disabled = false;
      deleteButton.disabled = false;
      setStatus("Version enregistrée · révision " + persistedRevision, "success");
      renderEditor();
      await refreshList();
    } catch (error) {
      setStatus(error?.message || "Chargement du document impossible.", "error");
    }
  }

  async function createDocument() {
    if (!leaveCurrent()) return;
    try {
      const created = await createPersonalBlockDocument(database, productId, ownerId);
      await openDocument(created.document.id, { confirmLeave: false });
      titleInput.focus();
      titleInput.select();
    } catch (error) {
      setStatus(error?.message || "Création du document impossible.", "error");
    }
  }

  async function saveCurrent() {
    if (!documentState || !dirty || saving) return;
    saving = true;
    saveButton.disabled = true;
    titleInput.disabled = true;
    deleteButton.disabled = true;
    exportButton.disabled = true;
    for (const control of editor.querySelectorAll("input, textarea, select, button")) control.disabled = true;
    for (const control of toolbar.querySelectorAll("button")) control.disabled = true;
    try {
      const saved = await savePersonalBlockDocument(database, productId, ownerId, documentState, {
        expectedRevision: persistedRevision
      });
      documentState = saved.document;
      persistedRevision = saved.revision;
      dirty = false;
      setStatus("Enregistré · révision " + persistedRevision, "success");
      renderEditor();
      await refreshList();
    } catch (error) {
      setStatus(error?.message || "Enregistrement impossible.", "error");
    } finally {
      saving = false;
      titleInput.disabled = !documentState;
      deleteButton.disabled = !documentState;
      exportButton.disabled = !documentState;
      for (const control of editor.querySelectorAll("input, textarea, select, button")) control.disabled = false;
      for (const control of toolbar.querySelectorAll("button")) control.disabled = !documentState;
      saveButton.disabled = !dirty || !documentState;
    }
  }

  async function deleteCurrent() {
    if (saving || !activeDocument || !globalThis.confirm("Supprimer définitivement ce document personnel ?")) return;
    try {
      await deletePersonalBlockDocument(database, productId, ownerId, activeDocument.id);
      activeDocument = null;
      documentState = null;
      persistedRevision = 0;
      dirty = false;
      titleInput.value = "";
      saveButton.disabled = true;
      exportButton.disabled = true;
      deleteButton.disabled = true;
      setStatus("Document supprimé.", "success");
      renderEditor();
      await refreshList();
    } catch (error) {
      setStatus(error?.message || "Suppression impossible.", "error");
    }
  }

  function exportCurrent() {
    if (!documentState) return;
    const markdown = serializeBlockDocument(documentState);
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = element("a");
    const filename = (documentState.title || "document").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "document";
    anchor.href = url;
    anchor.download = filename + ".md";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  titleInput.addEventListener("input", updateTitle);
  renderToolbar();
  renderEditor();
  await refreshList();
  return { database, identity, openDocument, canLeave: leaveCurrent, canSuspend: () => !saving };
}
