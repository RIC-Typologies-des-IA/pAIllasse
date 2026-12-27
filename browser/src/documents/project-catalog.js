import { assertBlockDocument, createBlock, createBlockDocument } from "./block-model.js";

const RESOURCE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const CATALOG_ENTRY_PREFIX = "catalog-entry-";

function requireText(value, label, maximum = 200) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new TypeError(label + " doit contenir entre 1 et " + maximum + " caractères.");
  }
  return value.trim();
}

function requireResourceId(resourceId) {
  if (typeof resourceId !== "string" || !RESOURCE_ID_PATTERN.test(resourceId)) {
    throw new TypeError("Identifiant de ressource documentaire invalide.");
  }
  return resourceId;
}

export function createProjectCatalogEntry({ resourceId, title, createdAt = new Date().toISOString() } = {}) {
  const id = requireResourceId(resourceId);
  const label = requireText(title, "Le titre du document");
  if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) {
    throw new TypeError("Date de création du document invalide.");
  }
  return createBlock("paragraph", {
    id: CATALOG_ENTRY_PREFIX + id,
    text: label,
    attrs: { catalogEntry: true, resourceId: id, documentStatus: "active", createdAt }
  });
}

export function createProjectCatalogDocument({ projectId, projectTitle, mainResourceId = "main-document" } = {}) {
  const id = requireText(projectId, "L'identifiant du projet", 256);
  const title = requireText(projectTitle, "Le nom du projet");
  return createBlockDocument({
    id: id + ":project-catalog",
    title: "Bibliothèque du projet",
    blocks: [createProjectCatalogEntry({ resourceId: mainResourceId, title })]
  });
}

export function listProjectCatalogEntries(document) {
  assertBlockDocument(document);
  const resources = new Set();
  const entries = [];
  for (const block of document.blocks) {
    if (block.attrs?.catalogEntry !== true) continue;
    const resourceId = requireResourceId(block.attrs.resourceId);
    if (resources.has(resourceId)) throw new Error("Une ressource documentaire apparaît plusieurs fois dans le catalogue.");
    resources.add(resourceId);
    const status = block.attrs.documentStatus || "active";
    if (status !== "active" && status !== "archived") {
      throw new Error("État d'entrée de catalogue invalide.");
    }
    const title = requireText(block.text || "Document sans titre", "Le titre du document");
    if (status === "archived") continue;
    entries.push({
      id: block.id,
      resourceId,
      title,
      createdAt: block.attrs.createdAt || null,
      status
    });
  }
  return entries;
}

export function renameProjectCatalogEntry(adapter, entryId, title) {
  if (!adapter || typeof adapter.replaceBlockText !== "function") {
    throw new TypeError("Un adaptateur de catalogue modifiable est requis.");
  }
  adapter.replaceBlockText(entryId, requireText(title, "Le titre du document"));
}

export function archiveProjectCatalogEntry(adapter, entryId) {
  if (!adapter || typeof adapter.setBlockAttribute !== "function") {
    throw new TypeError("Un adaptateur de catalogue modifiable est requis.");
  }
  adapter.setBlockAttribute(entryId, "documentStatus", "archived");
}
