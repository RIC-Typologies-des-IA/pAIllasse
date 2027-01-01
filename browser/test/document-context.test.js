import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDocumentContext,
  documentContextLabel,
  formatDocumentContextMessage
} from "../src/chat/document-context.js";

test("normalizes personal document selections without changing their provenance", () => {
  const context = normalizeDocumentContext({
    type: "document-selection", documentId: "personal-doc", documentTitle: "Notes",
    blockId: "block-a", quote: "Selected text"
  });
  assert.equal(context.source, "personal");
  assert.equal(context.projectId, null);
  assert.equal(documentContextLabel(context), "Passage documentaire joint · Notes");
  assert.match(formatDocumentContextMessage("Explain this", context), /document personal-doc, bloc block-a/);
});

test("preserves project identity and resource provenance in the chat context", () => {
  const context = normalizeDocumentContext({
    type: "document-selection", source: "project",
    documentId: "resource-42", resourceId: "resource-42",
    projectId: "project-7", projectTitle: "Atelier",
    documentTitle: "Hypothèses", blockId: "block-b", quote: "Passage partagé"
  });
  assert.equal(context.source, "project");
  assert.equal(documentContextLabel(context), "Passage documentaire joint · Projet Atelier · Hypothèses");
  const message = formatDocumentContextMessage("Compare these claims", context);
  assert.match(message, /projet project-7, ressource resource-42/);
  assert.match(message, /Compare these claims/);
  assert.match(message, /Passage partagé/);
  assert.ok(message.includes("\n\nContexte documentaire sélectionné"));
});

test("rejects incomplete project references, empty selections and oversized context", () => {
  const base = {
    type: "document-selection", documentId: "doc", blockId: "block", quote: "text"
  };
  assert.equal(normalizeDocumentContext({ ...base, source: "project" }), null);
  assert.equal(normalizeDocumentContext({ ...base, source: "unknown" }), null);
  assert.equal(normalizeDocumentContext({ ...base, quote: "  " }), null);
  assert.equal(normalizeDocumentContext({ ...base, quote: "x".repeat(20_001) }), null);
  assert.equal(formatDocumentContextMessage("Plain request", null), "Plain request");
});
