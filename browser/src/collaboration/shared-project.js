import * as Y from "yjs";

export const SHARED_PROJECT_SCHEMA_VERSION = 1;

export function createSharedProjectDoc(projectId, { doc = new Y.Doc() } = {}) {
  if (typeof projectId !== "string" || !projectId.trim()) throw new Error("Identité de projet requise.");
  const root = doc.getMap("paillasse-project");
  const existingProjectId = root.get("projectId");
  if (existingProjectId && existingProjectId !== projectId) throw new Error("Ce document collaboratif appartient à un autre projet.");
  const schemaVersion = root.get("schemaVersion");
  if (schemaVersion !== undefined && schemaVersion !== SHARED_PROJECT_SCHEMA_VERSION) throw new Error("Version de document collaboratif non prise en charge.");
  doc.transact(() => {
    root.set("projectId", projectId);
    root.set("schemaVersion", SHARED_PROJECT_SCHEMA_VERSION);
    for (const key of ["documents", "prompts", "experiments", "workflows", "comments", "metadata"]) {
      if (!(root.get(key) instanceof Y.Map)) root.set(key, new Y.Map());
    }
  }, "paillasse-init");

  const documents = root.get("documents");
  const prompts = root.get("prompts");
  const experiments = root.get("experiments");
  const workflows = root.get("workflows");
  const comments = root.get("comments");
  const metadata = root.get("metadata");

  const getText = (collection, id, initial = "") => {
    if (typeof id !== "string" || !id) throw new Error("Identifiant de ressource requis.");
    const existing = collection.get(id);
    if (existing instanceof Y.Text) return existing;
    const text = new Y.Text();
    if (typeof existing === "string") text.insert(0, existing);
    else if (initial) text.insert(0, String(initial));
    collection.set(id, text);
    return text;
  };
  const getArray = (collection, id) => {
    const existing = collection.get(id);
    if (existing instanceof Y.Array) return existing;
    const value = new Y.Array();
    collection.set(id, value);
    return value;
  };

  return {
    doc, root, documents, prompts, experiments, workflows, comments, metadata,
    getDocumentText: (id, initial) => getText(documents, id, initial),
    getPromptText: (id, initial) => getText(prompts, id, initial),
    getDocumentComments: id => getArray(comments, id)
  };
}
