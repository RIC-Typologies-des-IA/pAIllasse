import * as Y from "yjs";
import { assertBlockDocument } from "./block-model.js";

const SCHEMA = "paillasse/yjs-block-document";
const VERSION = 2;
const META_KEY = "paillasse.block-document.meta.v1";
const ORDER_KEY = "paillasse.block-document.order.v1";
const BLOCKS_KEY = "paillasse.block-document.blocks.v1";
const VERSIONS_KEY = "paillasse.block-document.versions.v1";
const ORIGIN = Object.freeze({ kind: "paillasse-block-document-adapter" });

function requireDocument(doc) {
  if (!doc || typeof doc.getMap !== "function" || typeof doc.transact !== "function") {
    throw new TypeError("Un Y.Doc ouvert est requis.");
  }
}

function requireBlockId(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 256) {
    throw new TypeError("Identifiant de bloc invalide.");
  }
}

function sharedText(value) {
  const text = new Y.Text();
  if (value) text.insert(0, value);
  return text;
}

function sharedBlock(block) {
  const record = new Y.Map();
  record.set("id", block.id);
  record.set("type", block.type);
  const attrs = new Y.Map();
  for (const [key, value] of Object.entries(block.attrs)) attrs.set(key, value);
  record.set("attrs", attrs);
  if (block.type === "table") {
    const columns = new Y.Array();
    const columnIds = block.rows[0].map((_, index) => "column-" + index);
    columns.insert(0, columnIds);
    const rows = new Y.Array();
    rows.insert(0, block.rows.map(values => {
      const sharedRow = new Y.Map();
      columnIds.forEach((columnId, index) => sharedRow.set(columnId, sharedText(values[index])));
      return sharedRow;
    }));
    record.set("columns", columns);
    record.set("rows", rows);
  } else if (typeof block.text === "string") {
    record.set("text", sharedText(block.text));
  }
  return record;
}

function readBlock(record) {
  if (!(record instanceof Y.Map)) return null;
  const attrsMap = record.get("attrs");
  if (!(attrsMap instanceof Y.Map)) throw new Error("Attributs de bloc collaboratif invalides.");
  const block = {
    id: record.get("id"),
    type: record.get("type"),
    attrs: Object.fromEntries(attrsMap.entries())
  };
  if (record.get("type") === "table") {
    const columns = record.get("columns");
    const rows = record.get("rows");
    if (!(columns instanceof Y.Array) || !(rows instanceof Y.Array)) {
      throw new Error("Structure de tableau collaboratif invalide.");
    }
    const columnIds = columns.toArray();
    if (columnIds.some(id => typeof id !== "string" || !id) || new Set(columnIds).size !== columnIds.length) {
      throw new Error("Identifiants de colonnes collaboratives invalides.");
    }
    block.rows = rows.toArray().map(row => {
      if (!(row instanceof Y.Map)) throw new Error("Ligne de tableau collaborative invalide.");
      return columnIds.map(columnId => {
        const cell = row.get(columnId);
        if (cell === undefined) return "";
        if (!(cell instanceof Y.Text)) throw new Error("Cellule de tableau collaborative invalide.");
        return cell.toString();
      });
    });
  } else if (record.get("text") instanceof Y.Text) {
    block.text = record.get("text").toString();
  }
  return block;
}

function replaceYText(target, value) {
  const next = String(value);
  const previous = target.toString();
  if (previous === next) return false;
  let prefix = 0;
  while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (suffix < previous.length - prefix && suffix < next.length - prefix &&
      previous[previous.length - suffix - 1] === next[next.length - suffix - 1]) suffix++;
  const removeCount = previous.length - prefix - suffix;
  if (removeCount) target.delete(prefix, removeCount);
  const insertion = next.slice(prefix, next.length - suffix);
  if (insertion) target.insert(prefix, insertion);
  return true;
}

/**
 * Adapt a Y.Doc to the pAIllasse block-document model.
 *
 * Text and table cells are Y.Text instances; block identity, type and attributes
 * are separate shared values. Commands are intentionally granular: replacing a
 * whole document snapshot would erase the merge semantics of concurrent edits.
 */
export function createYjsBlockDocumentAdapter(doc) {
  requireDocument(doc);
  const meta = doc.getMap(META_KEY);
  const order = doc.getArray(ORDER_KEY);
  const blocks = doc.getMap(BLOCKS_KEY);
  const versions = doc.getMap(VERSIONS_KEY);

  // Version 1 stored table rows as arrays of Y.Text cells. Version 2 uses
  // stable column IDs and row maps so concurrent column edits stay rectangular.
  // Upgrade persisted documents before exposing snapshots or write operations.
  if (meta.get("schema") === SCHEMA && meta.get("version") !== VERSION) {
    if (meta.get("version") !== 1) throw new Error("Version de document Yjs non prise en charge.");
    const migrations = [];
    for (const [blockId, record] of blocks.entries()) {
      if (!(record instanceof Y.Map) || record.get("type") !== "table") continue;
      const columns = record.get("columns");
      const rows = record.get("rows");
      if (columns instanceof Y.Array && rows instanceof Y.Array &&
          rows.toArray().every(row => row instanceof Y.Map)) continue;
      if (columns !== undefined || !(rows instanceof Y.Array)) {
        throw new Error("Structure de tableau historique invalide : " + blockId);
      }
      const legacyRows = rows.toArray();
      if (!legacyRows.length || legacyRows.some(row => !(row instanceof Y.Array))) {
        throw new Error("Lignes de tableau historique invalides : " + blockId);
      }
      const values = legacyRows.map(row => row.toArray().map(cell => {
        if (!(cell instanceof Y.Text)) throw new Error("Cellule de tableau historique invalide : " + blockId);
        return cell.toString();
      }));
      const width = values[0].length;
      if (!width || values.some(row => row.length !== width)) {
        throw new Error("Tableau historique non rectangulaire : " + blockId);
      }
      migrations.push({ record, values, columnIds: Array.from({ length: width }, (_, index) => "column-" + index) });
    }
    doc.transact(() => {
      for (const migration of migrations) {
        const columns = new Y.Array();
        columns.insert(0, migration.columnIds);
        const rows = new Y.Array();
        rows.insert(0, migration.values.map(values => {
          const row = new Y.Map();
          migration.columnIds.forEach((columnId, index) => row.set(columnId, sharedText(values[index])));
          return row;
        }));
        migration.record.set("columns", columns);
        migration.record.set("rows", rows);
      }
      meta.set("version", VERSION);
      const clientKey = String(doc.clientID);
      versions.set(clientKey, (versions.get(clientKey) || 0) + 1);
    }, ORIGIN);
  }

  function assertReady() {
    if (meta.get("schema") !== SCHEMA || meta.get("version") !== VERSION) {
      throw new Error("Le document Yjs n'est pas initialisé avec le schéma pAIllasse attendu.");
    }
  }

  function uniqueBlockIds() {
    const seen = new Set();
    const result = [];
    for (const id of order.toArray()) {
      if (typeof id !== "string" || seen.has(id) || !blocks.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
    return result;
  }

  function currentRevision() {
    let total = 0;
    for (const value of versions.values()) {
      if (!Number.isSafeInteger(value) || value < 0) throw new Error("Vecteur de révision Yjs invalide.");
      total += value;
    }
    if (!Number.isSafeInteger(total)) throw new Error("Révision collaborative hors limites.");
    return total;
  }

  function snapshot() {
    assertReady();
    const document = {
      schema: "paillasse/blocks",
      version: 1,
      id: meta.get("documentId"),
      title: meta.get("title") || "",
      revision: currentRevision(),
      blocks: uniqueBlockIds().map(id => readBlock(blocks.get(id)))
    };
    return assertBlockDocument(document);
  }

  function transact(change) {
    assertReady();
    let result;
    doc.transact(() => {
      result = change();
      const clientKey = String(doc.clientID);
      versions.set(clientKey, (versions.get(clientKey) || 0) + 1);
    }, ORIGIN);
    return result;
  }

  function requireSharedBlock(blockId, expectedType = null) {
    assertReady();
    requireBlockId(blockId);
    const record = blocks.get(blockId);
    if (!(record instanceof Y.Map)) throw new Error("Bloc collaboratif introuvable : " + blockId);
    if (expectedType && record.get("type") !== expectedType) {
      throw new TypeError("Le bloc " + blockId + " n'est pas de type " + expectedType + ".");
    }
    return record;
  }

  function initialize(document) {
    assertBlockDocument(document);
    const schema = meta.get("schema");
    if (schema) {
      assertReady();
      if (meta.get("documentId") !== document.id) {
        throw new Error("Ce Y.Doc appartient à un autre document.");
      }
      return snapshot();
    }
    if (meta.size || order.length || blocks.size || versions.size) {
      throw new Error("Le document Yjs contient un état partiel ; aucune initialisation destructive.");
    }
    doc.transact(() => {
      meta.set("schema", SCHEMA);
      meta.set("version", VERSION);
      meta.set("documentId", document.id);
      meta.set("title", document.title);
      for (const block of document.blocks) {
        blocks.set(block.id, sharedBlock(block));
        order.push([block.id]);
      }
    }, ORIGIN);
    return snapshot();
  }

  function setTitle(title) {
    if (typeof title !== "string") throw new TypeError("Le titre du document doit être une chaîne.");
    return transact(() => {
      meta.set("title", title);
      return title;
    });
  }

  function insertBlock(block, index = uniqueBlockIds().length) {
    assertReady();
    const ids = uniqueBlockIds();
    if (!Number.isInteger(index) || index < 0 || index > ids.length) {
      throw new RangeError("Position d'insertion collaborative invalide.");
    }
    const candidate = {
      schema: "paillasse/blocks", version: 1, id: meta.get("documentId"),
      title: meta.get("title") || "", revision: currentRevision(), blocks: [block]
    };
    assertBlockDocument(candidate);
    if (blocks.has(block.id)) throw new Error("Identifiant de bloc déjà utilisé : " + block.id);
    return transact(() => {
      blocks.set(block.id, sharedBlock(block));
      const raw = order.toArray();
      const nextId = ids[index];
      const rawIndex = nextId === undefined ? raw.length : raw.indexOf(nextId);
      order.insert(Math.max(0, rawIndex), [block.id]);
      return block.id;
    });
  }

  function deleteBlock(blockId) {
    assertReady();
    requireBlockId(blockId);
    if (!blocks.has(blockId)) throw new Error("Bloc collaboratif introuvable : " + blockId);
    return transact(() => {
      const raw = order.toArray();
      for (let index = raw.length - 1; index >= 0; index--) {
        if (raw[index] === blockId) order.delete(index, 1);
      }
      blocks.delete(blockId);
      return true;
    });
  }

  function moveBlock(blockId, index) {
    assertReady();
    requireBlockId(blockId);
    const ids = uniqueBlockIds();
    const from = ids.indexOf(blockId);
    if (from < 0) throw new Error("Bloc collaboratif introuvable : " + blockId);
    if (!Number.isInteger(index) || index < 0 || index >= ids.length) {
      throw new RangeError("Position de déplacement collaborative invalide.");
    }
    if (from === index) return false;
    return transact(() => {
      const remaining = ids.filter(id => id !== blockId);
      const nextId = remaining[index];
      const raw = order.toArray();
      for (let cursor = raw.length - 1; cursor >= 0; cursor--) {
        if (raw[cursor] === blockId) order.delete(cursor, 1);
      }
      const updatedRaw = order.toArray();
      const rawIndex = nextId === undefined ? updatedRaw.length : updatedRaw.indexOf(nextId);
      order.insert(Math.max(0, rawIndex), [blockId]);
      return true;
    });
  }

  function updateBlockText(blockId, index, deleteCount, insertText) {
    const record = requireSharedBlock(blockId);
    const text = record.get("text");
    if (!(text instanceof Y.Text)) throw new TypeError("Ce bloc ne contient pas de texte.");
    if (!Number.isInteger(index) || index < 0 || index > text.length ||
        !Number.isInteger(deleteCount) || deleteCount < 0 || deleteCount > text.length - index ||
        typeof insertText !== "string") {
      throw new RangeError("Opération de texte collaborative invalide.");
    }
    return transact(() => {
      if (deleteCount) text.delete(index, deleteCount);
      if (insertText) text.insert(index, insertText);
      return text.toString();
    });
  }

  function replaceBlockText(blockId, value) {
    if (typeof value !== "string") throw new TypeError("Le texte du bloc doit être une chaîne.");
    const record = requireSharedBlock(blockId);
    const text = record.get("text");
    if (!(text instanceof Y.Text)) throw new TypeError("Ce bloc ne contient pas de texte.");
    if (text.toString() === value) return value;
    return transact(() => {
      replaceYText(text, value);
      return text.toString();
    });
  }

  function setBlockAttribute(blockId, key, value) {
    if (typeof key !== "string" || !key.trim() || key === "id" || key === "type") {
      throw new TypeError("Clé d'attribut de bloc invalide.");
    }
    const attrs = requireSharedBlock(blockId).get("attrs");
    if (!(attrs instanceof Y.Map)) throw new Error("Attributs de bloc collaboratif invalides.");
    return transact(() => {
      if (value === undefined) attrs.delete(key);
      else {
        const encoded = JSON.stringify(value);
        if (encoded === undefined) throw new TypeError("L'attribut doit être une valeur JSON.");
        attrs.set(key, JSON.parse(encoded));
      }
      return value;
    });
  }

  function requireTableParts(blockId) {
    const record = requireSharedBlock(blockId, "table");
    const columns = record.get("columns");
    const rows = record.get("rows");
    if (!(columns instanceof Y.Array) || !(rows instanceof Y.Array)) {
      throw new Error("Structure de tableau collaboratif invalide.");
    }
    return { columns, rows };
  }

  function updateTableCell(blockId, rowIndex, cellIndex, value) {
    if (typeof value !== "string") throw new TypeError("La cellule doit être une chaîne.");
    const { columns, rows } = requireTableParts(blockId);
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= rows.length ||
        !Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= columns.length) {
      throw new RangeError("Cellule de tableau collaborative invalide.");
    }
    const row = rows.get(rowIndex);
    if (!(row instanceof Y.Map)) throw new Error("Ligne de tableau collaborative invalide.");
    const columnId = columns.get(cellIndex);
    const existing = row.get(columnId);
    if (existing instanceof Y.Text && existing.toString() === value) return value;
    return transact(() => {
      const cell = existing instanceof Y.Text ? existing : sharedText("");
      if (!(existing instanceof Y.Text)) row.set(columnId, cell);
      replaceYText(cell, value);
      return cell.toString();
    });
  }

  function insertTableRow(blockId, index, values = []) {
    const { columns, rows } = requireTableParts(blockId);
    const columnIds = columns.toArray();
    if (!Number.isInteger(index) || index < 0 || index > rows.length ||
        !Array.isArray(values) || values.some(value => typeof value !== "string") ||
        values.length > columnIds.length) {
      throw new TypeError("Insertion de ligne de tableau invalide.");
    }
    const row = new Y.Map();
    columnIds.forEach((columnId, cellIndex) => {
      const value = values[cellIndex] || "";
      if (value) row.set(columnId, sharedText(value));
    });
    return transact(() => { rows.insert(index, [row]); return index; });
  }

  function insertTableColumn(blockId, index, values = []) {
    const { columns, rows } = requireTableParts(blockId);
    if (!Number.isInteger(index) || index < 0 || index > columns.length ||
        !Array.isArray(values) || values.some(value => typeof value !== "string") ||
        values.length > rows.length) {
      throw new TypeError("Insertion de colonne de tableau invalide.");
    }
    if (typeof globalThis.crypto?.randomUUID !== "function") {
      throw new Error("Web Crypto randomUUID est requis pour créer une colonne collaborative.");
    }
    const columnId = "column-" + globalThis.crypto.randomUUID();
    return transact(() => {
      columns.insert(index, [columnId]);
      rows.toArray().forEach((row, rowIndex) => {
        if (!(row instanceof Y.Map)) throw new Error("Ligne de tableau collaborative invalide.");
        const value = values[rowIndex] || "";
        if (value) row.set(columnId, sharedText(value));
      });
      return index;
    });
  }

  function deleteTableRow(blockId, index) {
    const { rows } = requireTableParts(blockId);
    if (rows.length <= 2 || !Number.isInteger(index) || index < 0 || index >= rows.length) {
      throw new RangeError("Suppression de ligne invalide : deux lignes au minimum sont conservées.");
    }
    return transact(() => { rows.delete(index, 1); return true; });
  }

  function deleteTableColumn(blockId, index) {
    const { columns, rows } = requireTableParts(blockId);
    if (columns.length <= 1 || !Number.isInteger(index) || index < 0 || index >= columns.length) {
      throw new RangeError("Suppression de colonne invalide : une colonne au minimum est conservée.");
    }
    const columnId = columns.get(index);
    return transact(() => {
      columns.delete(index, 1);
      rows.toArray().forEach(row => {
        if (!(row instanceof Y.Map)) throw new Error("Ligne de tableau collaborative invalide.");
        row.delete(columnId);
      });
      return true;
    });
  }

  function createRelativeTextAnchor(blockId, start, end) {
    const text = requireSharedBlock(blockId).get("text");
    if (!(text instanceof Y.Text) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || end <= start || end > text.length) {
      throw new RangeError("Plage de texte collaborative invalide.");
    }
    return {
      start: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, start, 1)),
      end: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, end, -1))
    };
  }

  function resolveRelativeTextAnchor(blockId, startBytes, endBytes) {
    requireBlockId(blockId);
    const record = blocks.get(blockId);
    if (!(record instanceof Y.Map)) return { status: "orphaned", reason: "block-deleted" };
    const text = record.get("text");
    if (!(text instanceof Y.Text)) return { status: "orphaned", reason: "text-block-deleted" };
    if (!(startBytes instanceof Uint8Array) || !(endBytes instanceof Uint8Array)) {
      throw new TypeError("Positions relatives Yjs invalides.");
    }
    const start = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(startBytes), doc);
    const end = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(endBytes), doc);
    if (!start || !end || start.type !== text || end.type !== text) {
      return { status: "orphaned", reason: "relative-position-deleted" };
    }
    if (!Number.isSafeInteger(start.index) || !Number.isSafeInteger(end.index) ||
        start.index < 0 || end.index <= start.index || end.index > text.length) {
      return { status: "orphaned", reason: "empty-or-invalid-range" };
    }
    return {
      status: "resolved", blockId, start: start.index, end: end.index,
      quote: text.toString().slice(start.index, end.index)
    };
  }

  function createRelativeTextSelection(blockId, start, end) {
    const text = requireSharedBlock(blockId).get("text");
    if (!(text instanceof Y.Text) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || end < start || end > text.length) {
      throw new RangeError("Sélection de texte collaborative invalide.");
    }
    return {
      start: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, start, 1)),
      end: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, end, start === end ? 1 : -1))
    };
  }

  function resolveRelativeTextSelection(blockId, startBytes, endBytes) {
    requireBlockId(blockId);
    const record = blocks.get(blockId);
    if (!(record instanceof Y.Map)) return { status: "orphaned", reason: "block-deleted" };
    const text = record.get("text");
    if (!(text instanceof Y.Text)) return { status: "orphaned", reason: "text-block-deleted" };
    if (!(startBytes instanceof Uint8Array) || !(endBytes instanceof Uint8Array)) {
      throw new TypeError("Positions relatives Yjs invalides.");
    }
    const start = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(startBytes), doc);
    const end = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(endBytes), doc);
    if (!start || !end || start.type !== text || end.type !== text) {
      return { status: "orphaned", reason: "relative-position-deleted" };
    }
    if (!Number.isSafeInteger(start.index) || !Number.isSafeInteger(end.index) ||
        start.index < 0 || end.index < start.index || end.index > text.length) {
      return { status: "orphaned", reason: "invalid-range" };
    }
    return {
      status: "resolved", blockId, start: start.index, end: end.index,
      quote: text.toString().slice(start.index, end.index)
    };
  }

  function observe(listener) {
    if (typeof listener !== "function") throw new TypeError("Un observateur est requis.");
    const handler = (_update, origin) => {
      listener(snapshot(), { local: origin === ORIGIN });
    };
    doc.on("update", handler);
    return () => doc.off("update", handler);
  }

  return Object.freeze({
    initialize,
    snapshot,
    setTitle,
    insertBlock,
    deleteBlock,
    moveBlock,
    updateBlockText,
    replaceBlockText,
    setBlockAttribute,
    updateTableCell,
    insertTableRow,
    insertTableColumn,
    deleteTableRow,
    deleteTableColumn,
    createRelativeTextAnchor,
    resolveRelativeTextAnchor,
    createRelativeTextSelection,
    resolveRelativeTextSelection,
    observe
  });
}
