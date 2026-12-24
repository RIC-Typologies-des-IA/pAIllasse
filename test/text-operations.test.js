import test from "node:test";
import assert from "node:assert/strict";
import { sha256Text, buildTextOperations, applyTextOperations } from "../src/documents/text-operations.js";

test("computes a stable SHA-256 hash for UTF-8 text", async () => {
  assert.equal(await sha256Text("hello"), "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
});

test("creates one compact atomic operation for a word deletion", () => {
  const base = "Première phrase inchangée. Le texte à supprimer reste ici. Dernière phrase inchangée.";
  const draft = "Première phrase inchangée. Le texte reste ici. Dernière phrase inchangée.";
  const operations = buildTextOperations(base, draft, "guide", "session");
  assert.equal(operations.length, 1);
  assert.equal(operations[0].type, "replace-range");
  assert.equal(operations[0].deleteText, "à supprimer ");
  assert.equal(operations[0].insertText, "");
});

test("creates a patch that reconstructs the exact proposed text", async () => {
  const base = "alpha\nbeta\ngamma\n";
  const draft = "alpha\nbeta modifié\ngamma\n";
  const hash = await sha256Text(base);
  const operations = buildTextOperations(base, draft, "doc", "run");
  assert.equal(await applyTextOperations(base, hash, operations, "doc@" + hash), draft);
});

test("supports insertions, deletions and multiple separated edits", async () => {
  const base = "one two three four";
  const draft = "ONE two three FOUR!";
  const hash = await sha256Text(base);
  const operations = buildTextOperations(base, draft);
  assert.ok(operations.length >= 2);
  assert.equal(await applyTextOperations(base, hash, operations), draft);
});

test("uses UTF-16 offsets consistently for non-BMP characters", async () => {
  const base = "A😀B";
  const draft = "A😃B";
  const hash = await sha256Text(base);
  const operations = buildTextOperations(base, draft);
  assert.equal(operations[0].start, 1);
  assert.equal(operations[0].deleteText, "😀");
  assert.equal(await applyTextOperations(base, hash, operations), draft);
});

test("rejects patches against a stale base hash", async () => {
  const base = "original";
  const operations = buildTextOperations(base, "updated");
  const hash = await sha256Text(base);
  await assert.rejects(() => applyTextOperations("stale", hash, operations), /Version de départ différente/);
});

test("rejects overlapping or stale atomic ranges", async () => {
  const base = "abcdef";
  const hash = await sha256Text(base);
  await assert.rejects(() => applyTextOperations(base, hash, [
    { type: "replace-range", start: 1, deleteText: "bc", insertText: "x" },
    { type: "replace-range", start: 2, deleteText: "cd", insertText: "y" }
  ]), /invalide, périmée ou chevauchante/);
});

test("applies RGA insert and delete operations against the same base", async () => {
  const base = "abc";
  const hash = await sha256Text(base);
  const result = await applyTextOperations(base, hash, [
    { id: "insert", type: "insert", after: "resource:char:0", text: "X" },
    { type: "delete", targets: ["resource:char:1"] }
  ], "resource");
  assert.equal(result, "aXc");
});

test("rejects unknown operation types", async () => {
  const base = "abc";
  const hash = await sha256Text(base);
  await assert.rejects(() => applyTextOperations(base, hash, [
    { type: "execute", payload: "no" }
  ]), /Type d'opération textuelle inconnu/);
});
