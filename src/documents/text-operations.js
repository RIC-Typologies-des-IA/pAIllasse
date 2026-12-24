export async function sha256Text(value) {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto est requis pour calculer l'empreinte du document.");
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

const textTokens = value => String(value).match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];

export function buildTextOperations(base, draft, resourceKey = "resource", sessionId = "session") {
  const original = String(base), proposed = String(draft);
  const before = textTokens(original), after = textTokens(proposed);
  const n = before.length, m = after.length;
  const edits = [];
  const pushEdit = (start, deleteText, insertText) => {
    if (deleteText || insertText) edits.push({ start, deleteText, insertText });
  };

  if (n * m <= 4_000_000) {
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = before[i] === after[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0, offset = 0, editStart = null, deleted = "", inserted = "";
    const flush = () => {
      if (editStart !== null) pushEdit(editStart, deleted, inserted);
      editStart = null; deleted = ""; inserted = "";
    };
    while (i < n || j < m) {
      if (i < n && j < m && before[i] === after[j]) {
        flush(); offset += before[i].length; i++; j++; continue;
      }
      if (editStart === null) editStart = offset;
      if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) inserted += after[j++];
      else if (i < n) { deleted += before[i]; offset += before[i].length; i++; }
    }
    flush();
  } else {
    let i = 0, j = 0;
    while (i < n && j < m && before[i] === after[j]) { i++; j++; }
    let lastBefore = n - 1, lastAfter = m - 1;
    while (lastBefore >= i && lastAfter >= j && before[lastBefore] === after[lastAfter]) {
      lastBefore--; lastAfter--;
    }
    const start = before.slice(0, i).join("").length;
    const deleteText = before.slice(i, lastBefore + 1).join("");
    const insertText = after.slice(j, lastAfter + 1).join("");
    pushEdit(start, deleteText, insertText);
  }

  return edits.map((edit, index) => ({
    id: sessionId + ":" + resourceKey + ":range:" + index,
    type: "replace-range",
    ...edit
  }));
}

export async function applyTextOperations(base, expectedBaseHash, operations, resourceKey = "resource") {
  const source = String(base);
  const actualHash = await sha256Text(source);
  if (actualHash !== expectedBaseHash) throw new Error("Version de départ différente : opération refusée.");
  const list = Array.isArray(operations) ? operations : [];
  if (list.every(operation => operation.type === "replace-range")) {
    const ordered = [...list].sort((a, b) => b.start - a.start);
    let previousStart = source.length + 1, result = source;
    for (const operation of ordered) {
      const start = Number(operation.start), deleted = String(operation.deleteText || "");
      if (!Number.isInteger(start) || start < 0 || start + deleted.length > source.length ||
          start + deleted.length > previousStart || result.slice(start, start + deleted.length) !== deleted) {
        throw new Error("Opération de plage invalide, périmée ou chevauchante.");
      }
      result = result.slice(0, start) + String(operation.insertText || "") + result.slice(start + deleted.length);
      previousStart = start;
    }
    return result;
  }

  const nodes = new Map(), root = "$root";
  let parent = root;
  for (let index = 0; index < source.length; index++) {
    const id = resourceKey + ":char:" + index;
    nodes.set(id, { id, parent, value: source[index], deleted: false, kind: "base" });
    parent = id;
  }
  for (const operation of list) {
    if (operation.type === "delete") {
      for (const id of operation.targets || []) {
        const node = nodes.get(id);
        if (node) node.deleted = true;
      }
    } else if (operation.type === "insert") {
      let after = operation.after || root;
      for (let index = 0; index < String(operation.text || "").length; index++) {
        const id = operation.id + ":char:" + index;
        nodes.set(id, {
          id, parent: after, value: operation.text[index], deleted: false,
          kind: "insert", operationId: operation.id
        });
        after = id;
      }
    } else {
      throw new Error("Type d'opération textuelle inconnu : " + operation.type);
    }
  }

  const children = new Map();
  for (const node of nodes.values()) {
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  const order = (left, right) => {
    if (left.kind !== right.kind) return left.kind === "insert" ? -1 : 1;
    if (left.kind === "insert" && right.kind === "insert") return left.operationId.localeCompare(right.operationId);
    return left.id.localeCompare(right.id);
  };
  for (const siblings of children.values()) siblings.sort(order);
  let output = "";
  const visit = id => {
    for (const node of children.get(id) || []) {
      if (!node.deleted) output += node.value;
      visit(node.id);
    }
  };
  visit(root);
  return output;
}
