import {
  createBlock, applyBlockTransaction, serializeBlockDocument
} from "./src/documents/block-model.js";
import {
  createPersonalBlockDocument, listPersonalBlockDocuments,
  loadPersonalBlockDocument, savePersonalBlockDocument
} from "./src/documents/repository.js";

const byId = id => document.getElementById(id);
const labels = {
  paragraph: "Paragraphe",
  heading: "Titre",
  quote: "Citation",
  code: "Code",
  "list-item": "Élément de liste",
  divider: "Séparateur",
  table: "Tableau"
};

export async function mountBlockEditorUI({ database, storageAvailable }) {
  const select = byId("block-document-select");
  const title = byId("block-document-title");
  const editor = byId("block-editor");
  const status = byId("block-document-status");
  const saveButton = byId("block-document-save");
  const newButton = byId("block-document-new");
  const exportButton = byId("block-document-export");
  const markdown = byId("block-document-markdown");
  let current = null;
  let storageRevision = null;
  let dirty = false;
  let initialized = false;
  let busy = false;
  const writable = Boolean(database && storageAvailable);
  const addButtons = [...document.querySelectorAll("[data-add-block]")];

  function updateControls() {
    const editingEnabled = writable && initialized && Boolean(current) && !busy;
    newButton.disabled = !writable || !initialized || busy;
    saveButton.disabled = !editingEnabled || !dirty;
    title.disabled = !editingEnabled;
    exportButton.disabled = !current;
    for (const button of addButtons) button.disabled = !editingEnabled;
  }

  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle("error", error);
    updateControls();
  };

  function updateDocument(operation) {
    syncTitle();
    current = applyBlockTransaction(current, {
      expectedRevision: current.revision,
      operations: [operation]
    });
    dirty = true;
    setStatus("Modifications non enregistrées.");
    updateControls();
  }

  function makeButton(label, action, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (className) button.className = className;
    button.addEventListener("click", action);
    return button;
  }

  function renderBlocks() {
    editor.replaceChildren();
    if (!current) {
      const empty = document.createElement("p");
      empty.className = "block-editor-empty";
      empty.textContent = "Créez un document personnel pour commencer.";
      editor.append(empty);
      return;
    }
    if (!current.blocks.length) {
      const empty = document.createElement("p");
      empty.className = "block-editor-empty";
      empty.textContent = "Document vide. Ajoutez un bloc depuis la barre d'outils.";
      editor.append(empty);
    }

    current.blocks.forEach((block, index) => {
      const card = document.createElement("article");
      card.className = "block-card";
      card.dataset.blockId = block.id;
      const header = document.createElement("header");
      header.className = "block-card-header";
      const label = document.createElement("strong");
      label.textContent = labels[block.type];
      const actions = document.createElement("div");
      actions.className = "block-card-actions";
      actions.append(
        makeButton("↑", () => {
          if (index > 0) {
            updateDocument({ type: "move", blockId: block.id, index: index - 1 });
            renderBlocks();
          }
        }, "block-icon-button"),
        makeButton("↓", () => {
          if (index < current.blocks.length - 1) {
            updateDocument({ type: "move", blockId: block.id, index: index + 1 });
            renderBlocks();
          }
        }, "block-icon-button"),
        makeButton("Supprimer", () => {
          updateDocument({ type: "delete", blockId: block.id });
          renderBlocks();
        }, "danger-button")
      );
      header.append(label, actions);
      card.append(header);

      if (block.type === "divider") {
        const rule = document.createElement("hr");
        card.append(rule);
      } else if (block.type === "table") {
        const table = document.createElement("table");
        table.className = "block-table";
        block.rows.forEach((row, rowIndex) => {
          const tr = document.createElement("tr");
          row.forEach((cell, cellIndex) => {
            const td = document.createElement(rowIndex === 0 ? "th" : "td");
            const input = document.createElement("input");
            input.type = "text";
            input.value = cell;
            input.setAttribute("aria-label", `Cellule ${rowIndex + 1}, colonne ${cellIndex + 1}`);
            input.addEventListener("input", () => {
              const rows = current.blocks.find(item => item.id === block.id).rows.map(items => [...items]);
              rows[rowIndex][cellIndex] = input.value;
              updateDocument({ type: "update", blockId: block.id, patch: { rows } });
            });
            td.append(input);
            tr.append(td);
          });
          table.append(tr);
        });
        card.append(table);
        card.append(makeButton("Ajouter une ligne", () => {
          const latest = current.blocks.find(item => item.id === block.id);
          const rows = [...latest.rows.map(row => [...row]), latest.rows[0].map(() => "")];
          updateDocument({ type: "update", blockId: block.id, patch: { rows } });
          renderBlocks();
        }));
      } else {
        const input = document.createElement("textarea");
        input.className = "block-text-input";
        input.rows = block.type === "code" ? 5 : block.type === "paragraph" ? 3 : 2;
        input.value = block.text;
        input.spellcheck = block.type !== "code";
        input.setAttribute("aria-label", labels[block.type]);
        input.addEventListener("input", () => {
          updateDocument({ type: "update", blockId: block.id, patch: { text: input.value } });
        });
        card.append(input);
        if (block.type === "heading") {
          const level = document.createElement("select");
          level.setAttribute("aria-label", "Niveau du titre");
          for (let value = 1; value <= 6; value++) {
            const option = document.createElement("option");
            option.value = String(value);
            option.textContent = "Titre " + value;
            level.append(option);
          }
          level.value = String(block.attrs.level);
          level.addEventListener("change", () => {
            updateDocument({ type: "update", blockId: block.id, patch: { attrs: { ...block.attrs, level: Number(level.value) } } });
          });
          card.append(level);
        }
      }
      editor.append(card);
    });
  }

  function renderCurrent() {
    title.value = current?.title || "";
    renderBlocks();
    updateControls();
  }

  async function refreshList(selectedId = current?.id || "") {
    const entries = await listPersonalBlockDocuments(database);
    select.replaceChildren();
    for (const entry of entries) {
      const option = document.createElement("option");
      option.value = entry.id;
      option.textContent = entry.title || "Sans titre";
      select.append(option);
    }
    select.disabled = entries.length === 0;
    select.value = entries.some(entry => entry.id === selectedId) ? selectedId : (entries[0]?.id || "");
  }

  async function load(id) {
    const loaded = await loadPersonalBlockDocument(database, id);
    if (!loaded) throw new Error("Ce document n'existe plus.");
    current = loaded.document;
    storageRevision = loaded.revision;
    dirty = false;
    markdown.value = "";
    renderCurrent();
    setStatus("Document personnel chargé.");
  }

  function confirmDiscard() {
    return !dirty || window.confirm("Des modifications du document ne sont pas enregistrées. Les abandonner ?");
  }

  function syncTitle() {
    if (!current || current.title === title.value) return;
    current = { ...current, title: title.value };
    dirty = true;
    setStatus("Modifications non enregistrées.");
  }

  title.addEventListener("input", syncTitle);
  title.addEventListener("change", syncTitle);

  select.addEventListener("change", async () => {
    if (!initialized || busy || !select.value || select.value === current?.id) return;
    if (!confirmDiscard()) {
      select.value = current?.id || "";
      return;
    }
    busy = true;
    updateControls();
    try { await load(select.value); }
    catch (error) { setStatus(error.message, true); }
    finally { busy = false; updateControls(); }
  });

  newButton.addEventListener("click", async () => {
    if (!initialized || busy || !writable || !confirmDiscard()) return;
    busy = true;
    updateControls();
    try {
      const created = await createPersonalBlockDocument(database, { title: "Nouveau document" });
      current = created.document;
      storageRevision = created.revision;
      dirty = false;
      await refreshList(current.id);
      renderCurrent();
      setStatus("Document personnel créé localement.");
    } catch (error) { setStatus(error.message, true); }
    finally {
      busy = false;
      updateControls();
      if (current) { title.focus(); title.select(); }
    }
  });

  saveButton.addEventListener("click", async () => {
    if (!initialized || busy || !writable || !current) return;
    syncTitle();
    if (!dirty) return;
    busy = true;
    updateControls();
    try {
      const documentToSave = { ...current, title: title.value };
      const saved = await savePersonalBlockDocument(database, documentToSave, { expectedRevision: storageRevision });
      current = saved.document;
      storageRevision = saved.revision;
      dirty = false;
      await refreshList(current.id);
      renderCurrent();
      setStatus("Document personnel enregistré.");
    } catch (error) { setStatus(error.message, true); }
    finally { busy = false; updateControls(); }
  });

  for (const button of addButtons) {
    button.addEventListener("click", () => {
      if (!initialized || !current || !writable) return;
      const type = button.dataset.addBlock;
      const options = type === "heading" ? { text: "", attrs: { level: 2 } }
        : type === "list-item" ? { text: "", attrs: { ordered: false } }
        : type === "code" ? { text: "", attrs: { language: "" } }
        : type === "table" ? { rows: [["Colonne 1", "Colonne 2"], ["", ""]] }
        : {};
      const block = createBlock(type, options);
      updateDocument({ type: "insert", index: current.blocks.length, block });
      renderBlocks();
    });
  }

  exportButton.addEventListener("click", () => {
    if (!current) return;
    markdown.value = serializeBlockDocument(current);
    markdown.focus();
    markdown.select();
    setStatus("Markdown généré. Copiez le contenu si vous souhaitez le réutiliser.");
  });

  updateControls();

  if (!database) {
    current = null;
    renderCurrent();
    initialized = true;
    setStatus("Stockage local indisponible : les documents personnels ne peuvent pas être chargés.", true);
    return;
  }
  try {
    await refreshList();
    if (select.value) await load(select.value);
    else {
      renderCurrent();
      setStatus(writable
        ? "Aucun document personnel. Créez-en un pour commencer."
        : "Lecture seule : le stockage local est indisponible.");
    }
  } catch (error) {
    renderCurrent();
    setStatus(error.message, true);
  } finally {
    initialized = true;
    updateControls();
  }
}
