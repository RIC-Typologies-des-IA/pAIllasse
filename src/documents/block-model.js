const DOCUMENT_SCHEMA = "paillasse/blocks";
const DOCUMENT_VERSION = 1;
const BLOCK_TYPES = new Set(["paragraph", "heading", "quote", "code", "list-item", "divider", "table"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string";

function makeId(prefix) {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Web Crypto randomUUID est requis ; fournissez un identifiant explicite.");
  }
  return prefix + "_" + globalThis.crypto.randomUUID();
}

export function createBlock(type, { id = makeId("block"), text = "", attrs = {}, rows } = {}) {
  if (!BLOCK_TYPES.has(type)) throw new TypeError("Type de bloc inconnu : " + type);
  const block = { id, type, attrs: { ...attrs } };
  if (type === "table") block.rows = Array.isArray(rows) ? rows.map(row => [...row]) : [["", ""], ["", ""]];
  else block.text = String(text);
  return block;
}

export function createBlockDocument({ id = makeId("document"), title = "", blocks = [] } = {}) {
  const document = {
    schema: DOCUMENT_SCHEMA,
    version: DOCUMENT_VERSION,
    id,
    title: String(title),
    revision: 0,
    blocks: blocks.map(cloneBlock)
  };
  assertBlockDocument(document);
  return document;
}

function cloneBlock(block) {
  return {
    ...block,
    attrs: isRecord(block?.attrs) ? { ...block.attrs } : block?.attrs,
    ...(Array.isArray(block?.rows) ? { rows: block.rows.map(row => [...row]) } : {})
  };
}

function validateBlock(block, index) {
  const fail = message => { throw new TypeError("Bloc " + index + " : " + message); };
  if (!isRecord(block)) fail("un objet est requis.");
  if (!isText(block.id) || !block.id.trim() || block.id.length > 256) fail("identifiant invalide.");
  if (!BLOCK_TYPES.has(block.type)) fail("type inconnu.");
  if (!isRecord(block.attrs)) fail("attrs doit être un objet.");
  if (block.type === "table") {
    if (!Array.isArray(block.rows) || block.rows.length < 2 ||
        block.rows.some(row => !Array.isArray(row) || row.length < 1 || row.some(cell => !isText(cell)))) {
      fail("un tableau doit contenir au moins deux lignes de cellules textuelles.");
    }
    const width = block.rows[0].length;
    if (block.rows.some(row => row.length !== width)) fail("les lignes du tableau doivent avoir la même largeur.");
    if (Object.hasOwn(block, "text")) fail("un tableau ne porte pas de champ text.");
    return;
  }
  if (!isText(block.text)) fail("text doit être une chaîne.");
  if (Object.hasOwn(block, "rows")) fail("ce type de bloc ne porte pas de lignes.");
  if (block.type === "heading" && !Number.isInteger(block.attrs.level)) fail("le niveau du titre est requis.");
  if (block.type === "heading" && (block.attrs.level < 1 || block.attrs.level > 6)) fail("le niveau du titre doit être compris entre 1 et 6.");
  if (block.type === "list-item" && typeof block.attrs.ordered !== "boolean") fail("attrs.ordered doit être booléen.");
  if (block.type === "code" && block.attrs.language !== undefined && !isText(block.attrs.language)) fail("attrs.language doit être une chaîne.");
}

export function assertBlockDocument(document) {
  if (!isRecord(document) || document.schema !== DOCUMENT_SCHEMA || document.version !== DOCUMENT_VERSION) {
    throw new TypeError("Format de document à blocs non pris en charge.");
  }
  if (!isText(document.id) || !document.id.trim() || !isText(document.title)) {
    throw new TypeError("Identité ou titre de document invalide.");
  }
  if (!Number.isSafeInteger(document.revision) || document.revision < 0) {
    throw new TypeError("Révision de document invalide.");
  }
  if (!Array.isArray(document.blocks)) throw new TypeError("blocks doit être un tableau.");
  const ids = new Set();
  document.blocks.forEach((block, index) => {
    validateBlock(block, index);
    if (ids.has(block.id)) throw new TypeError("Identifiant de bloc dupliqué : " + block.id);
    ids.add(block.id);
  });
  return document;
}

/**
 * Apply one atomic, revision-checked transaction.
 * Operations are insert, update, move and delete; block identity is immutable.
 */
export function applyBlockTransaction(source, transaction) {
  assertBlockDocument(source);
  if (!isRecord(transaction) || transaction.expectedRevision !== source.revision ||
      !Array.isArray(transaction.operations) || transaction.operations.length === 0) {
    throw new Error("Transaction documentaire invalide ou basée sur une révision périmée.");
  }
  const next = { ...source, blocks: source.blocks.map(cloneBlock) };
  const findIndex = id => next.blocks.findIndex(block => block.id === id);

  for (const operation of transaction.operations) {
    if (!isRecord(operation)) throw new TypeError("Opération documentaire invalide.");
    if (operation.type === "insert") {
      const index = operation.index;
      if (!Number.isInteger(index) || index < 0 || index > next.blocks.length) {
        throw new RangeError("Position d'insertion invalide.");
      }
      const block = cloneBlock(operation.block);
      if (next.blocks.some(item => item.id === block.id)) throw new Error("Identifiant de bloc déjà utilisé : " + block.id);
      validateBlock(block, index);
      next.blocks.splice(index, 0, block);
    } else if (operation.type === "update") {
      const index = findIndex(operation.blockId);
      if (index < 0) throw new Error("Bloc introuvable : " + operation.blockId);
      if (!isRecord(operation.patch) || Object.hasOwn(operation.patch, "id") || Object.hasOwn(operation.patch, "type")) {
        throw new TypeError("Une mise à jour ne peut pas modifier l'identité ni le type du bloc.");
      }
      const updated = { ...next.blocks[index], ...operation.patch };
      if (Object.hasOwn(operation.patch, "attrs")) updated.attrs = { ...operation.patch.attrs };
      if (Object.hasOwn(operation.patch, "rows") && Array.isArray(operation.patch.rows)) {
        updated.rows = operation.patch.rows.map(row => [...row]);
      }
      validateBlock(updated, index);
      next.blocks[index] = updated;
    } else if (operation.type === "move") {
      const from = findIndex(operation.blockId);
      if (from < 0) throw new Error("Bloc introuvable : " + operation.blockId);
      const [block] = next.blocks.splice(from, 1);
      if (!Number.isInteger(operation.index) || operation.index < 0 || operation.index > next.blocks.length) {
        throw new RangeError("Position de déplacement invalide.");
      }
      next.blocks.splice(operation.index, 0, block);
    } else if (operation.type === "delete") {
      const index = findIndex(operation.blockId);
      if (index < 0) throw new Error("Bloc introuvable : " + operation.blockId);
      next.blocks.splice(index, 1);
    } else {
      throw new TypeError("Type d'opération documentaire inconnu : " + operation.type);
    }
  }

  next.revision += 1;
  assertBlockDocument(next);
  return next;
}

const escapeCell = value => String(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
const unescapeCell = value => value.replace(/<br\s*\/?>/gi, "\n").replace(/\\\|/g, "|").replace(/\\\\/g, "\\");

export function serializeBlockDocument(document) {
  assertBlockDocument(document);
  const output = [];
  for (const block of document.blocks) {
    if (block.type === "paragraph") output.push(block.text);
    else if (block.type === "heading") output.push("#".repeat(block.attrs.level) + " " + block.text);
    else if (block.type === "quote") output.push(...block.text.split("\n").map(line => "> " + line));
    else if (block.type === "code") output.push("```" + (block.attrs.language || ""), block.text, "```");
    else if (block.type === "list-item") output.push((block.attrs.ordered ? "1. " : "- ") + block.text);
    else if (block.type === "divider") output.push("---");
    else if (block.type === "table") {
      const [header, ...body] = block.rows;
      output.push("| " + header.map(escapeCell).join(" | ") + " |");
      output.push("| " + header.map(() => "---").join(" | ") + " |");
      for (const row of body) output.push("| " + row.map(escapeCell).join(" | ") + " |");
    }
    output.push("");
  }
  return output.join("\n").replace(/\n+$/, "") + (output.length ? "\n" : "");
}

function parseTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let cell = "", escaped = false;
  for (const char of trimmed) {
    if (escaped) { cell += "\\" + char; escaped = false; }
    else if (char === "\\") escaped = true;
    else if (char === "|") { cells.push(unescapeCell(cell.trim())); cell = ""; }
    else cell += char;
  }
  if (escaped) cell += "\\";
  cells.push(unescapeCell(cell.trim()));
  return cells;
}

export function parseMarkdown(markdown, { id = makeId("document"), title = "", idFactory = () => makeId("block") } = {}) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  const add = (type, options = {}) => blocks.push(createBlock(type, { id: idFactory(), ...options }));
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    if (/^```/.test(line)) {
      const language = line.slice(3).trim();
      const code = [];
      index++;
      while (index < lines.length && !/^```\s*$/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index++;
      add("code", { text: code.join("\n"), attrs: language ? { language } : {} });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { add("heading", { text: heading[2], attrs: { level: heading[1].length } }); index++; continue; }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { add("divider"); index++; continue; }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) quote.push(lines[index++].replace(/^>\s?/, ""));
      add("quote", { text: quote.join("\n") });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) {
      const header = parseTableRow(line);
      index += 2;
      const rows = [header];
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) rows.push(parseTableRow(lines[index++]));
      if (rows.every(row => row.length === header.length)) add("table", { rows });
      else add("paragraph", { text: [line, ...lines.slice(index - rows.length + 1, index)].join("\n") });
      continue;
    }
    const list = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.*)$/);
    if (list) {
      const ordered = Boolean(list[2]);
      while (index < lines.length) {
        const item = lines[index].match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.*)$/);
        if (!item || Boolean(item[2]) !== ordered) break;
        add("list-item", { text: item[3], attrs: { ordered } });
        index++;
      }
      continue;
    }
    const paragraph = [line];
    index++;
    while (index < lines.length && lines[index].trim() &&
      !/^(#{1,6})\s+/.test(lines[index]) && !/^```/.test(lines[index]) &&
      !/^>\s?/.test(lines[index]) && !/^\s*(?:([-+*])|(\d+)[.)])\s+/.test(lines[index]) &&
      !/^\s*(---|\*\*\*|___)\s*$/.test(lines[index])) {
      paragraph.push(lines[index++]);
    }
    add("paragraph", { text: paragraph.join("\n") });
  }
  return createBlockDocument({ id, title, blocks });
}

export function createBlockTextAnchor(blockId, text, start, end) {
  if (typeof blockId !== "string" || !blockId.trim()) throw new TypeError("blockId est requis pour une ancre.");
  const value = String(text ?? ""), from = Math.max(0, Math.min(value.length, Number(start) || 0));
  const to = Math.max(from, Math.min(value.length, Number(end) || 0));
  if (from === to) return null;
  return {
    version: 1,
    blockId,
    offsetEncoding: "utf-16",
    start: from,
    end: to,
    quote: value.slice(from, to),
    prefix: value.slice(Math.max(0, from - 48), from),
    suffix: value.slice(to, Math.min(value.length, to + 48))
  };
}

export function resolveBlockTextAnchor(document, anchor) {
  assertBlockDocument(document);
  if (!anchor || typeof anchor.blockId !== "string") return { status: "unanchored" };
  const block = document.blocks.find(item => item.id === anchor.blockId);
  if (!block) return { status: "orphaned", reason: "block-deleted" };
  if (typeof block.text !== "string") return { status: "orphaned", reason: "block-has-no-text" };
  const quote = String(anchor.quote ?? "");
  if (!quote) return { status: "orphaned", reason: "empty-quote" };
  const start = Number(anchor.start), end = Number(anchor.end);
  if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start &&
      block.text.slice(start, end) === quote) return { status: "resolved", blockId: block.id, start, end, exact: true };
  const matches = [];
  let cursor = 0;
  while ((cursor = block.text.indexOf(quote, cursor)) !== -1) {
    const prefix = String(anchor.prefix ?? ""), suffix = String(anchor.suffix ?? "");
    const left = prefix ? block.text.slice(Math.max(0, cursor - prefix.length), cursor) : "";
    const right = suffix ? block.text.slice(cursor + quote.length, cursor + quote.length + suffix.length) : "";
    const score = Number(Boolean(prefix && left.endsWith(prefix))) + Number(Boolean(suffix && right.startsWith(suffix)));
    matches.push({ start: cursor, end: cursor + quote.length, score });
    cursor += Math.max(1, quote.length);
  }
  if (!matches.length) return { status: "orphaned", reason: "quote-not-found" };
  matches.sort((a, b) => b.score - a.score);
  if (matches.length > 1 && matches[0].score === matches[1].score) return { status: "ambiguous" };
  return { status: "resolved", blockId: block.id, start: matches[0].start, end: matches[0].end, exact: false };
}
