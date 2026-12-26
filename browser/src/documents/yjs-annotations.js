import * as Y from "yjs";
import { resolveBlockTextAnchor } from "./block-model.js";

const COMMENTS_KEY = "paillasse.block-document.annotations.v1";
const ORIGIN = Object.freeze({ kind: "paillasse-yjs-annotations" });
const MAX_TEXT_LENGTH = 20_000;

function requireId(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 256) {
    throw new TypeError(label + " invalide.");
  }
  return value;
}

function requireBody(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_TEXT_LENGTH) {
    throw new TypeError(label + " doit contenir entre 1 et 20 000 caractères.");
  }
  return value.trim();
}

function createId() {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis pour créer un commentaire.");
  }
  return "thread_" + globalThis.crypto.randomUUID();
}

function timestamp() {
  return new Date().toISOString();
}

function validateReply(reply) {
  if (!reply || typeof reply !== "object" || typeof reply.id !== "string" ||
      !reply.id || typeof reply.body !== "string" || !reply.body.trim() ||
      reply.body.length > MAX_TEXT_LENGTH || typeof reply.authorId !== "string" ||
      !reply.authorId || typeof reply.createdAt !== "string" || !reply.createdAt) {
    throw new Error("Réponse de commentaire Yjs invalide.");
  }
  return reply;
}

function readThread(record) {
  if (!(record instanceof Y.Map)) throw new Error("Fil de commentaires Yjs invalide.");
  const replies = record.get("replies");
  const start = record.get("startRelative");
  const end = record.get("endRelative");
  const thread = {
    id: record.get("id"),
    anchor: {
      version: 1,
      blockId: record.get("blockId"),
      offsetEncoding: "yjs-relative",
      start: start instanceof Uint8Array ? Array.from(start) : null,
      end: end instanceof Uint8Array ? Array.from(end) : null,
      quote: record.get("quote"),
      prefix: record.get("prefix"),
      suffix: record.get("suffix")
    },
    body: record.get("body"),
    authorId: record.get("authorId"),
    status: record.get("status"),
    createdAt: record.get("createdAt"),
    updatedAt: record.get("updatedAt"),
    replies: replies instanceof Y.Array ? replies.toArray().map(validateReply) : null
  };
  if (typeof thread.id !== "string" || !thread.id ||
      typeof thread.anchor.blockId !== "string" || !thread.anchor.blockId ||
      !thread.anchor.start || !thread.anchor.end ||
      typeof thread.anchor.quote !== "string" || !thread.anchor.quote ||
      typeof thread.anchor.prefix !== "string" || typeof thread.anchor.suffix !== "string" ||
      typeof thread.body !== "string" || !thread.body.trim() ||
      typeof thread.authorId !== "string" || !thread.authorId ||
      !["open", "resolved"].includes(thread.status) ||
      typeof thread.createdAt !== "string" || typeof thread.updatedAt !== "string" ||
      !Array.isArray(thread.replies)) {
    throw new Error("Fil de commentaires Yjs invalide.");
  }
  const replyIds = new Set();
  for (const reply of thread.replies) {
    if (replyIds.has(reply.id)) throw new Error("Identifiant de réponse Yjs dupliqué.");
    replyIds.add(reply.id);
  }
  return thread;
}

export function createYjsAnnotationAdapter(doc, blockAdapter) {
  if (!doc || typeof doc.getMap !== "function" || typeof doc.transact !== "function" ||
      !blockAdapter || typeof blockAdapter.createRelativeTextAnchor !== "function" ||
      typeof blockAdapter.resolveRelativeTextAnchor !== "function" ||
      typeof blockAdapter.snapshot !== "function") {
    throw new TypeError("Un Y.Doc et son adaptateur de document à blocs sont requis.");
  }
  const threads = doc.getMap(COMMENTS_KEY);

  function getRecord(id) {
    requireId(id, "Identifiant de fil");
    const record = threads.get(id);
    if (!(record instanceof Y.Map)) throw new Error("Fil de commentaires introuvable.");
    readThread(record);
    return record;
  }

  function createComment({
    blockId, start, end, body, authorId, id = createId(), createdAt = timestamp()
  } = {}) {
    requireId(id, "Identifiant de fil");
    requireId(blockId, "Identifiant de bloc");
    const text = requireBody(body, "Le commentaire");
    const author = requireId(authorId, "Identifiant d'auteur");
    if (typeof createdAt !== "string" || !createdAt) throw new TypeError("Date de commentaire invalide.");
    const document = blockAdapter.snapshot();
    const block = document.blocks.find(item => item.id === blockId);
    if (!block) throw new Error("Bloc collaboratif introuvable.");
    if (typeof block.text !== "string") {
      throw new Error("Les commentaires Yjs ciblent uniquement les blocs textuels.");
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || end <= start || end > block.text.length) {
      throw new RangeError("Sélection textuelle collaborative invalide.");
    }
    const quote = block.text.slice(start, end);
    const positions = blockAdapter.createRelativeTextAnchor(blockId, start, end);
    const record = new Y.Map();
    const replies = new Y.Array();
    record.set("id", id);
    record.set("blockId", blockId);
    record.set("startRelative", positions.start);
    record.set("endRelative", positions.end);
    record.set("quote", quote);
    record.set("prefix", block.text.slice(Math.max(0, start - 48), start));
    record.set("suffix", block.text.slice(end, end + 48));
    record.set("body", text);
    record.set("authorId", author);
    record.set("status", "open");
    record.set("createdAt", createdAt);
    record.set("updatedAt", createdAt);
    record.set("replies", replies);
    if (threads.has(id)) throw new Error("Identifiant de fil déjà utilisé.");
    doc.transact(() => threads.set(id, record), ORIGIN);
    return readThread(record);
  }

  function replyToComment(id, { body, authorId, replyId = createId(), createdAt = timestamp() } = {}) {
    const record = getRecord(id);
    if (record.get("status") !== "open") throw new Error("Un fil résolu doit être rouvert avant d'y répondre.");
    const replies = record.get("replies");
    const reply = {
      id: requireId(replyId, "Identifiant de réponse"),
      body: requireBody(body, "La réponse"),
      authorId: requireId(authorId, "Identifiant d'auteur"),
      createdAt
    };
    validateReply(reply);
    if (replies.toArray().some(item => item.id === reply.id)) throw new Error("Identifiant de réponse déjà utilisé.");
    doc.transact(() => {
      replies.push([reply]);
      record.set("updatedAt", createdAt);
    }, ORIGIN);
    return readThread(record);
  }

  function setCommentResolved(id, resolved) {
    const record = getRecord(id);
    if (typeof resolved !== "boolean") throw new TypeError("L'état de résolution doit être booléen.");
    if ((record.get("status") === "resolved") === resolved) return readThread(record);
    doc.transact(() => {
      record.set("status", resolved ? "resolved" : "open");
      record.set("updatedAt", timestamp());
    }, ORIGIN);
    return readThread(record);
  }

  function resolveCommentAnchor(id) {
    const thread = readThread(getRecord(id));
    const relative = blockAdapter.resolveRelativeTextAnchor(
      thread.anchor.blockId,
      new Uint8Array(thread.anchor.start),
      new Uint8Array(thread.anchor.end)
    );
    if (relative.status !== "resolved") return relative;
    if (relative.quote === thread.anchor.quote) return { ...relative, exact: true };
    const fallback = resolveBlockTextAnchor(blockAdapter.snapshot(), {
      version: 1,
      blockId: thread.anchor.blockId,
      offsetEncoding: "utf-16",
      start: relative.start,
      end: relative.end,
      quote: thread.anchor.quote,
      prefix: thread.anchor.prefix,
      suffix: thread.anchor.suffix
    });
    if (fallback.status === "resolved") return { ...fallback, exact: false };
    if (fallback.status === "ambiguous") return fallback;
    return { status: "orphaned", reason: "quoted-text-not-found" };
  }

  function listComments() {
    return [...threads.values()].map(readThread)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  }

  function observe(listener) {
    if (typeof listener !== "function") throw new TypeError("Un observateur est requis.");
    const handler = events => listener(listComments(), {
      local: events[0]?.transaction?.local === true
    });
    threads.observeDeep(handler);
    return () => threads.unobserveDeep(handler);
  }

  return Object.freeze({
    createComment,
    replyToComment,
    setCommentResolved,
    resolveCommentAnchor,
    listComments,
    observe
  });
}
