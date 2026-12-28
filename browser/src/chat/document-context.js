export function normalizeDocumentContext(value) {
  if (!value || value.type !== "document-selection" ||
      typeof value.documentId !== "string" || !value.documentId ||
      typeof value.blockId !== "string" || !value.blockId ||
      typeof value.quote !== "string" || !value.quote.trim() || value.quote.length > 20_000) return null;
  const source = value.source === "project" ? "project" : "personal";
  if (source === "project" &&
      (typeof value.projectId !== "string" || !value.projectId ||
       typeof value.resourceId !== "string" || !value.resourceId)) return null;
  return {
    type: "document-selection",
    documentId: value.documentId,
    documentTitle: String(value.documentTitle || "Document sans titre").slice(0, 200),
    blockId: value.blockId,
    quote: value.quote,
    source,
    projectId: source === "project" ? value.projectId.slice(0, 256) : null,
    projectTitle: source === "project" && typeof value.projectTitle === "string"
      ? value.projectTitle.slice(0, 200) : null,
    resourceId: source === "project" ? value.resourceId.slice(0, 128) : null
  };
}

export function documentContextLabel(context) {
  if (!context) return "";
  const origin = context.source === "project"
    ? "Projet " + (context.projectTitle || context.projectId) + " · "
    : "";
  return "Passage documentaire joint · " + origin + context.documentTitle;
}

export function formatDocumentContextMessage(request, context) {
  if (!context) return request;
  const origin = context.source === "project"
    ? "projet " + context.projectId + ", ressource " + context.resourceId + ", "
    : "document ";
  return "Demande:\\n" + request + "\\n\\nContexte documentaire sélectionné (« " +
    context.documentTitle + " », " + origin + context.documentId + ", bloc " +
    context.blockId + ") :\\n" + context.quote;
}
