import { createBlockTextAnchor, resolveBlockTextAnchor, assertBlockDocument } from "./block-model.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const MAX_COMMENT_LENGTH = 20_000;
const MAX_REPLIES = 500;
const now = () => new Date().toISOString();

function requireText(value, label, max = MAX_COMMENT_LENGTH) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(label + " doit être un texte non vide de " + max + " caractères maximum.");
  }
  return value.trim();
}

function makeId() {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis pour créer un commentaire.");
  }
  return "comment_" + globalThis.crypto.randomUUID();
}

export function assertAnnotationThread(thread) {
  if (!isRecord(thread) || typeof thread.id !== "string" || !thread.id.trim() ||
      !isRecord(thread.anchor) || thread.anchor.version !== 1 ||
      typeof thread.anchor.blockId !== "string" || !thread.anchor.blockId.trim() ||
      thread.anchor.blockId.length > 256 || thread.anchor.offsetEncoding !== "utf-16" ||
      !Number.isSafeInteger(thread.anchor.start) || !Number.isSafeInteger(thread.anchor.end) ||
      thread.anchor.start < 0 || thread.anchor.end <= thread.anchor.start ||
      typeof thread.anchor.quote !== "string" || !thread.anchor.quote ||
      thread.anchor.quote.length !== thread.anchor.end - thread.anchor.start ||
      typeof thread.anchor.prefix !== "string" || thread.anchor.prefix.length > 48 ||
      typeof thread.anchor.suffix !== "string" || thread.anchor.suffix.length > 48 ||
      typeof thread.body !== "string" || !thread.body.trim() || thread.body.length > MAX_COMMENT_LENGTH ||
      typeof thread.authorId !== "string" || !thread.authorId.trim() || thread.authorId.length > 256 ||
      !["open", "resolved"].includes(thread.status) ||
      typeof thread.createdAt !== "string" || !thread.createdAt ||
      typeof thread.updatedAt !== "string" || !thread.updatedAt ||
      !Array.isArray(thread.replies) || thread.replies.length > MAX_REPLIES) {
    throw new TypeError("Fil de commentaires invalide.");
  }
  const replyIds = new Set();
  for (const reply of thread.replies) {
    if (!isRecord(reply) || typeof reply.id !== "string" || !reply.id.trim() ||
        replyIds.has(reply.id) || typeof reply.body !== "string" || !reply.body.trim() ||
        reply.body.length > MAX_COMMENT_LENGTH || typeof reply.authorId !== "string" ||
        !reply.authorId.trim() || typeof reply.createdAt !== "string") {
      throw new TypeError("Réponse de commentaire invalide.");
    }
    replyIds.add(reply.id);
  }
  return thread;
}

export function createAnnotationThread(document, {
  blockId, start, end, body, authorId, id = makeId(), timestamp = now()
} = {}) {
  assertBlockDocument(document);
  const block = document.blocks.find(item => item.id === blockId);
  if (!block || typeof block.text !== "string") {
    throw new Error("Les commentaires ciblés nécessitent un bloc textuel existant.");
  }
  const text = requireText(body, "Le commentaire");
  const anchor = createBlockTextAnchor(blockId, block.text, start, end);
  if (!anchor) throw new Error("Sélectionnez un passage non vide avant de commenter.");
  const thread = {
    id, anchor, body: text, authorId: requireText(authorId, "L'identité de l'auteur", 256),
    status: "open", replies: [], createdAt: timestamp, updatedAt: timestamp
  };
  return assertAnnotationThread(thread);
}

export function resolveAnnotationAnchor(document, thread) {
  assertBlockDocument(document);
  assertAnnotationThread(thread);
  return resolveBlockTextAnchor(document, thread.anchor);
}

export function addAnnotationReply(thread, { body, authorId, id = makeId(), timestamp = now() } = {}) {
  assertAnnotationThread(thread);
  if (thread.status === "resolved") throw new Error("Un fil résolu doit être rouvert avant d'y répondre.");
  if (thread.replies.length >= MAX_REPLIES) throw new Error("Ce fil a atteint sa limite de réponses.");
  const reply = {
    id, body: requireText(body, "La réponse"), authorId: requireText(authorId, "L'identité de l'auteur", 256),
    createdAt: timestamp
  };
  const next = { ...thread, replies: [...thread.replies, reply], updatedAt: timestamp };
  return assertAnnotationThread(next);
}

export function setAnnotationResolved(thread, resolved, timestamp = now()) {
  assertAnnotationThread(thread);
  if (typeof resolved !== "boolean") throw new TypeError("L'état de résolution doit être booléen.");
  return assertAnnotationThread({ ...thread, status: resolved ? "resolved" : "open", updatedAt: timestamp });
}
