import { assertBlockDocument, createBlock, createBlockDocument } from "./block-model.js";

const RESOURCE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const CATALOG_ENTRY_PREFIX = "catalog-entry-";
const CATALOG_COLLECTION_PREFIX = "catalog-collection-";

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

export function createProjectCatalogCollection({ collectionId, title, createdAt = new Date().toISOString() } = {}) {
  const id = requireResourceId(collectionId);
  const label = requireText(title, "Le nom de la collection");
  if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) {
    throw new TypeError("Date de création de la collection invalide.");
  }
  return createBlock("paragraph", {
    id: CATALOG_COLLECTION_PREFIX + id,
    text: label,
    attrs: { catalogCollection: true, collectionId: id, collectionStatus: "active", createdAt }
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
  const collections = new Set();
  const entries = [];
  for (const block of document.blocks) {
    if (block.attrs?.catalogCollection === true) {
      const collectionId = requireResourceId(block.attrs.collectionId);
      if (collections.has(collectionId)) throw new Error("Une collection apparaît plusieurs fois dans le catalogue.");
      collections.add(collectionId);
      if (block.attrs.collectionStatus !== "active") throw new Error("État de collection invalide.");
      requireText(block.text || "Collection sans nom", "Le nom de la collection");
      continue;
    }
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
      status,
      collectionId: block.attrs.collectionId ? requireResourceId(block.attrs.collectionId) : null
    });
  }
  for (const entry of entries) {
    if (entry.collectionId && !collections.has(entry.collectionId)) {
      throw new Error("Le document référence une collection absente du catalogue.");
    }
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


export function listProjectCatalogCollections(document) {
  assertBlockDocument(document);
  const collections = [];
  const ids = new Set();
  for (const block of document.blocks) {
    if (block.attrs?.catalogCollection !== true) continue;
    if (block.attrs.collectionStatus !== "active") throw new Error("État de collection invalide.");
    const collectionId = requireResourceId(block.attrs.collectionId);
    if (ids.has(collectionId)) throw new Error("Une collection apparaît plusieurs fois dans le catalogue.");
    ids.add(collectionId);
    collections.push({
      id: block.id,
      collectionId,
      title: requireText(block.text || "Collection sans nom", "Le nom de la collection"),
      createdAt: block.attrs.createdAt || null
    });
  }
  return collections;
}

export function moveProjectCatalogEntry(adapter, entryId, collectionId = null) {
  if (!adapter || typeof adapter.setBlockAttribute !== "function") {
    throw new TypeError("Un adaptateur de catalogue modifiable est requis.");
  }
  if (typeof adapter.snapshot !== "function") {
    throw new TypeError("Un instantané de catalogue est requis pour déplacer un document.");
  }
  const snapshot = adapter.snapshot();
  if (!listProjectCatalogEntries(snapshot).some(entry => entry.id === entryId)) {
    throw new Error("L'entrée documentaire est introuvable dans le catalogue partagé.");
  }
  if (collectionId === null) {
    adapter.setBlockAttribute(entryId, "collectionId", null);
    return;
  }
  const targetId = requireResourceId(collectionId);
  if (!listProjectCatalogCollections(snapshot).some(collection => collection.collectionId === targetId)) {
    throw new Error("La collection cible n'existe pas dans le catalogue partagé.");
  }
  adapter.setBlockAttribute(entryId, "collectionId", targetId);
}
