import * as Y from "yjs";
import {
  assertBlockDocument, applyBlockTransaction
} from "./block-model.js";

const META_KEY = "paillasse.block-document.metadata.v1";
const BLOCKS_KEY = "paillasse.block-document.blocks.v1";
const ORDER_KEY = "paillasse.block-document.order.v1";
const SCHEMA = "paillasse/blocks";
const VERSION = 1;

function requireDocument(doc) {
  if (!doc || typeof doc.getMap !== "function" || typeof doc.getArray !== "function" ||
      typeof doc.transact !== "function") throw new TypeError("Un document Yjs est requis.");
}

function toYRows(sourceRows) {
  const rows = new Y.Array();
  for (const cells of sourceRows) {
    const row = new Y.Array();
    for (const cell of cells) {
      const text = new Y.Text();
      if (cell) text.insert(0, cell);
      row.push([text]);
    }
    rows.push([row]);
  }
  return rows;
}

function toYBlock(block) {
  const value = new Y.Map();
  value.set("id", block.id);
  value.set("type", block.type);
  value.set("attrs", { ...block.attrs });
  if (block.type === "table") {
    value.set("rows", toYRows(block.rows));
  } else {
    const text = new Y.Text();
    if (block.text) text.insert(0, block.text);
    value.set("text", text);
  }
  return value;
}

function fromYBlock(value) {
  if (!(value instanceof Y.Map)) throw new TypeError("Entrée de bloc Yjs invalide.");
  const block = {
    id: value.get("id"),
    type: value.get("type"),
    attrs: { ...(value.get("attrs") || {}) }
  };
  if (block.type === "table") {
    const rows = value.get("rows");
    if (!(rows instanceof Y.Array)) throw new TypeError("Lignes de tableau Yjs invalides.");
    block.rows = rows.toArray().map(row => {
      if (!(row instanceof Y.Array)) throw new TypeError("Ligne de tableau Yjs invalide.");
      return row.toArray().map(cell => {
        if (!(cell instanceof Y.Text)) throw new TypeError("Cellule de tableau Yjs invalide.");
        return cell.toString();
      });
    });
  } else {
    const text = value.get("text");
    if (!(text instanceof Y.Text)) throw new TypeError("Texte de bloc Yjs invalide.");
    block.text = text.toString();
  }
  return block;
}

/**
 * Seed a new Y.Doc before connecting it to peers.
 * This is intentionally separate from open: peers never race to initialize a shared document.
 */
export function seedYjsBlockDocument(doc, initialDocument) {
  requireDocument(doc);
  assertBlockDocument(initialDocument);
  const metadata = doc.getMap(META_KEY);
  const blocks = doc.getMap(BLOCKS_KEY);
  const order = doc.getArray(ORDER_KEY);
  if (metadata.size || blocks.size || order.length) {
    throw new Error("Le document Yjs contient déjà des données documentaires ; initialisation refusée.");
  }
  doc.transact(() => {
    metadata.set("schema", SCHEMA);
    metadata.set("version", VERSION);
    metadata.set("id", initialDocument.id);
    metadata.set("title", initialDocument.title);
    for (const block of initialDocument.blocks) {
      blocks.set(block.id, toYBlock(block));
      order.push([block.id]);
    }
  }, "paillasse-block-document-seed");
  return doc;
}

export function openYjsBlockDocument({ doc, onChange = () => {}, onError = () => {} } = {}) {
  requireDocument(doc);
  if (typeof onChange !== "function") throw new TypeError("onChange doit être une fonction.");
  if (typeof onError !== "function") throw new TypeError("onError doit être une fonction.");
  const metadata = doc.getMap(META_KEY);
  const blocks = doc.getMap(BLOCKS_KEY);
  const order = doc.getArray(ORDER_KEY);
  if (metadata.get("schema") !== SCHEMA || metadata.get("version") !== VERSION) {
    throw new Error("Le document Yjs n'a pas été initialisé avec le schéma de blocs attendu.");
  }

  let closed = false;
  function readSnapshot() {
    if (closed) throw new Error("L'adaptateur documentaire Yjs est fermé.");
    const seen = new Set();
    const content = [];
    for (const id of order.toArray()) {
      if (typeof id !== "string" || seen.has(id) || !blocks.has(id)) continue;
      seen.add(id);
      content.push(fromYBlock(blocks.get(id)));
    }
    const document = {
      schema: SCHEMA,
      version: VERSION,
      id: metadata.get("id"),
      title: metadata.get("title"),
      revision: 0,
      blocks: content
    };
    assertBlockDocument(document);
    return { document, stateVector: Y.encodeStateVector(doc) };
  }

  function notify() {
    if (closed) return;
    try { onChange(readSnapshot().document); } catch (error) {
      try { onError(error); } catch {}
    }
  }
  blocks.observeDeep(notify);
  order.observe(notify);

  function textForBlock(blockId) {
    if (closed) throw new Error("L'adaptateur documentaire Yjs est fermé.");
    const block = blocks.get(blockId);
    if (!(block instanceof Y.Map)) throw new Error("Bloc introuvable : " + blockId);
    const text = block.get("text");
    if (!(text instanceof Y.Text)) throw new Error("Ce bloc ne contient pas de texte éditable.");
    return text;
  }

  function transact({ expectedStateVector, operations } = {}) {
    if (closed) throw new Error("L'adaptateur documentaire Yjs est fermé.");
    if (!(expectedStateVector instanceof Uint8Array)) {
      throw new TypeError("Le vecteur d'état lu avec le document est requis.");
    }
    const currentVector = Y.encodeStateVector(doc);
    if (currentVector.length !== expectedStateVector.length ||
        currentVector.some((byte, index) => byte !== expectedStateVector[index])) {
      throw new Error("Le document a changé depuis sa lecture ; relisez-le avant de modifier sa structure.");
    }
    const { document } = readSnapshot();
    // Validate the entire batch before touching shared state. Yjs transactions do not roll back exceptions.
    const candidate = applyBlockTransaction(document, { expectedRevision: 0, operations });

    doc.transact(() => {
      for (const operation of operations) {
        if (operation.type === "insert") {
          const block = toYBlock(operation.block);
          blocks.set(operation.block.id, block);
          const visible = readSnapshot().document.blocks.map(item => item.id);
          const beforeId = visible[operation.index];
          const physicalIndex = beforeId ? order.toArray().indexOf(beforeId) : order.length;
          order.insert(Math.max(0, physicalIndex), [operation.block.id]);
        } else if (operation.type === "update") {
          const block = blocks.get(operation.blockId);
          if (Object.hasOwn(operation.patch, "text")) {
            const text = block.get("text");
            text.delete(0, text.length);
            if (operation.patch.text) text.insert(0, operation.patch.text);
          }
          if (Object.hasOwn(operation.patch, "attrs")) block.set("attrs", { ...operation.patch.attrs });
          if (Object.hasOwn(operation.patch, "rows")) {
            block.set("rows", toYRows(candidate.blocks.find(item => item.id === operation.blockId).rows));
          }
        } else if (operation.type === "move") {
          const positions = [];
          order.toArray().forEach((id, index) => { if (id === operation.blockId) positions.push(index); });
          for (const index of positions.reverse()) order.delete(index, 1);
          const visible = readSnapshot().document.blocks.map(item => item.id);
          const targetId = visible[operation.index];
          const targetIndex = targetId ? order.toArray().indexOf(targetId) : order.length;
          order.insert(Math.max(0, targetIndex), [operation.blockId]);
        } else if (operation.type === "delete") {
          blocks.delete(operation.blockId);
          const positions = [];
          order.toArray().forEach((id, index) => { if (id === operation.blockId) positions.push(index); });
          for (const index of positions.reverse()) order.delete(index, 1);
        }
      }
    }, "paillasse-block-document-transaction");
    return readSnapshot().document;
  }

  return {
    readSnapshot,
    textForBlock,
    transact,
    close() {
      if (closed) return;
      closed = true;
      blocks.unobserveDeep(notify);
      order.unobserve(notify);
    }
  };
}
