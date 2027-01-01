const RESOURCE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

export function normalizeDocumentContext(value) {
  if (!value || value.type !== "document-selection" ||
      typeof value.documentId !== "string" || !value.documentId || value.documentId.length > 256 ||
      typeof value.blockId !== "string" || !value.blockId || value.blockId.length > 128 ||
      typeof value.quote !== "string" || !value.quote.trim() || value.quote.length > 20_000 ||
      (value.source !== undefined && !["personal", "project"].includes(value.source))) return null;
  const source = value.source || "personal";
  if (source === "project" &&
      (typeof value.projectId !== "string" || !value.projectId || value.projectId.length > 256 ||
       typeof value.resourceId !== "string" || !RESOURCE_ID_PATTERN.test(value.resourceId))) return null;
  return {
    type: "document-selection",
    documentId: value.documentId,
    documentTitle: String(value.documentTitle || "Document sans titre").slice(0, 200),
    blockId: value.blockId,
    quote: value.quote,
    source,
    projectId: source === "project" ? value.projectId : null,
    projectTitle: source === "project" && typeof value.projectTitle === "string"
      ? value.projectTitle.slice(0, 200) : null,
    resourceId: source === "project" ? value.resourceId : null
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
  return "Demande:\n" + request + "\n\nContexte documentaire sélectionné (« " +
    context.documentTitle + " », " + origin + context.documentId + ", bloc " +
    context.blockId + ") :\n" + context.quote;
}
