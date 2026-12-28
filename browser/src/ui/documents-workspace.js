import { createLocalParticipantIdentity } from "../collaboration/identity-vault.js";
import { createBlock, applyBlockTransaction, assertBlockDocument, serializeBlockDocument } from "../documents/block-model.js";
import { createAnnotationThread, resolveAnnotationAnchor } from "../documents/annotations.js";
import {
  createPersonalBlockDocument, listPersonalBlockDocuments, loadPersonalBlockDocument,
  savePersonalBlockDocument, deletePersonalBlockDocument,
  addPersonalDocumentAnnotation, replyToPersonalDocumentAnnotation,
  setPersonalDocumentAnnotationResolved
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

export async function renderPersonalDocumentsWorkspace({ root, product, storageState, onBack, presentationControls, onSendSelectionToChat }) {
  const database = storageState.db;
  const productId = product.id;
  const identity = await createLocalParticipantIdentity(database, productId);
  const ownerId = identity.id;
  let documents = await listPersonalBlockDocuments(database, productId, ownerId);
  let activeDocument = null;
  let documentState = null;
  let persistedRevision = 0;
  let annotations = [];
  let annotationRevision = 0;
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
  brandText.append(element("div", "brand-copy", product.identity.title), element("p", "brand-subtitle", "Laboratoire IA du RIC"));
  brand.append(logo, brandText);
  const nav = element("nav", "topbar-navigation");
  nav.setAttribute("aria-label", "Espaces de travail");
  nav.append(button("Chat", "button button-secondary", () => {
    if (leaveCurrent()) onBack?.();
  }));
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

  function annotationRevisions() {
    return { expectedDocumentRevision: persistedRevision, expectedAnnotationRevision: annotationRevision };
  }

  async function addComment(block, textarea, selectedRange = null) {
    if (!documentState || dirty || saving) {
      setStatus("Enregistrez le document avant de commenter une sélection.", "warning");
      return;
    }
    const start = Number.isInteger(selectedRange?.start) ? selectedRange.start : textarea.selectionStart;
    const end = Number.isInteger(selectedRange?.end) ? selectedRange.end : textarea.selectionEnd;
    console.log("addComment range", selectedRange, start, end);
    if (start === end) {
      setStatus("Sélectionnez d'abord le passage à commenter.", "warning");
      textarea.focus();
      return;
    }
    const body = globalThis.prompt("Votre commentaire sur le passage sélectionné :");
    if (body === null || !body.trim()) return;
    try {
      const thread = createAnnotationThread(documentState, {
        blockId: block.id, start, end, body, authorId: ownerId
      });
      const result = await addPersonalDocumentAnnotation(
        database, productId, ownerId, activeDocument.id, thread, annotationRevisions()
      );
      annotations = result.annotations;
      annotationRevision = result.annotationRevision;
      setStatus("Commentaire ajouté.", "success");
      renderEditor();
    } catch (error) {
      setStatus(error?.message || "Ajout du commentaire impossible.", "error");
    }
  }

  async function replyToAnnotation(thread) {
    const body = globalThis.prompt("Votre réponse :");
    if (body === null || !body.trim()) return;
    try {
      const result = await replyToPersonalDocumentAnnotation(
        database, productId, ownerId, activeDocument.id, thread.id,
        { body, authorId: ownerId }, annotationRevisions()
      );
      annotations = result.annotations;
      annotationRevision = result.annotationRevision;
      setStatus("Réponse ajoutée.", "success");
      renderEditor();
    } catch (error) {
      setStatus(error?.message || "Réponse impossible.", "error");
    }
  }

  async function toggleAnnotationResolution(thread) {
    try {
      const resolved = thread.status !== "resolved";
      const result = await setPersonalDocumentAnnotationResolved(
        database, productId, ownerId, activeDocument.id, thread.id, resolved, annotationRevisions()
      );
      annotations = result.annotations;
      annotationRevision = result.annotationRevision;
      setStatus(resolved ? "Discussion résolue." : "Discussion rouverte.", "success");
      renderEditor();
    } catch (error) {
      setStatus(error?.message || "Mise à jour du commentaire impossible.", "error");
    }
  }

  function renderAnnotationThread(thread, resolution) {
    const item = element("section", "annotation-thread" + (thread.status === "resolved" ? " is-resolved" : ""));
    const quote = element("blockquote", "annotation-quote", "« " + thread.anchor.quote + " »");
    const body = element("p", "annotation-body", thread.body);
    const meta = element("p", "annotation-meta",
      (thread.status === "resolved" ? "Résolu" : "Ouvert") +
      (resolution.status === "resolved" && !resolution.exact ? " · passage retrouvé" : "") +
      (resolution.status === "orphaned" ? " · ancre perdue" : "") +
      (resolution.status === "ambiguous" ? " · ancre ambiguë" : "")
    );
    item.append(quote, body, meta);
    for (const reply of thread.replies) {
      item.append(element("p", "annotation-reply", reply.body));
    }
    const actions = element("div", "annotation-actions");
    if (thread.status === "open") actions.append(button("Répondre", "button button-secondary button-small", () => replyToAnnotation(thread)));
    actions.append(button(thread.status === "resolved" ? "Rouvrir" : "Résoudre", "button button-secondary button-small", () => toggleAnnotationResolution(thread)));
    item.append(actions);
    return item;
  }

  function renderOrphanedAnnotations() {
    if (!documentState) return;
    const orphaned = annotations.filter(thread => {
      const result = resolveAnnotationAnchor(documentState, thread);
      return result.status !== "resolved" && !documentState.blocks.some(block => block.id === thread.anchor.blockId);
    });
    if (!orphaned.length) return;
    const section = element("section", "annotation-orphans");
    section.append(element("h3", "", "Commentaires sans ancre active"));
    section.append(element("p", "", "Le passage cité n'a pas pu être retrouvé sans ambiguïté. Les commentaires sont conservés ; aucune ancre n'est déplacée automatiquement."));
    for (const thread of orphaned) {
      section.append(renderAnnotationThread(thread, resolveAnnotationAnchor(documentState, thread)));
    }
    editor.append(section);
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
      renderOrphanedAnnotations();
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
        let commentSelection = null;
        const captureCommentSelection = () => {
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          console.log("captureCommentSelection", block.id, start, end);
          if (start !== end) commentSelection = { start, end };
        };
        textarea.addEventListener("select", captureCommentSelection);
        const commentButton = button("Commenter la sélection", "button button-secondary button-small", () =>
          addComment(block, textarea, commentSelection)
        );
        commentButton.addEventListener("pointerdown", captureCommentSelection);
        commentButton.addEventListener("mousedown", event => {
          captureCommentSelection();
          event.preventDefault();
        });
        commentButton.disabled = dirty || saving;
        commentButton.title = dirty ? "Enregistrez le document avant de commenter." : "Ajouter un commentaire au passage sélectionné.";
        card.append(commentButton);
        const sendSelectionButton = button("Interroger le chat sur la sélection", "button button-secondary button-small", () => {
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          if (start === end) {
            setStatus("Sélectionnez d'abord le passage à transmettre au chat.", "warning");
            textarea.focus();
            return;
          }
          const quote = textarea.value.slice(start, end);
          if (!quote.trim()) {
            setStatus("La sélection ne contient aucun texte à transmettre.", "warning");
            return;
          }
          if (quote.length > 20_000) {
            setStatus("La sélection dépasse la limite de 20 000 caractères.", "warning");
            return;
          }
          onSendSelectionToChat?.({
            type: "document-selection",
            documentId: activeDocument.id,
            documentTitle: documentState.title,
            blockId: block.id,
            quote
          });
        });
        sendSelectionButton.disabled = !onSendSelectionToChat || saving;
        sendSelectionButton.title = "Transmettre uniquement le passage sélectionné au chat.";
        card.append(sendSelectionButton);
        const blockAnnotations = annotations.filter(thread => thread.anchor.blockId === block.id);
        for (const thread of blockAnnotations) {
          card.append(renderAnnotationThread(thread, resolveAnnotationAnchor(documentState, thread)));
        }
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
    renderOrphanedAnnotations();
  }

  async function openDocument(id, { confirmLeave = true } = {}) {
    if (confirmLeave && !leaveCurrent()) return;
    try {
      const loaded = await loadPersonalBlockDocument(database, productId, ownerId, id);
      if (!loaded) return;
      activeDocument = { id };
      documentState = loaded.document;
      persistedRevision = loaded.revision;
      annotations = loaded.annotations || [];
      annotationRevision = loaded.annotationRevision || 0;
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
      annotations = [];
      annotationRevision = 0;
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
  return { database, identity, openDocument };
}
