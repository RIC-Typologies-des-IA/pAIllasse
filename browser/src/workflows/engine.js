import { getSetting, putSetting } from "../storage/indexeddb.js";

const clone = value => structuredClone(value ?? null);
const ALLOWED_TYPES = new Set(["score", "model", "tool", "transform", "condition", "output"]);
const pathValue = (root, path) => String(path || "").split(".").filter(Boolean)
  .reduce((value, key) => value == null ? undefined : value[key], root);

const WORKFLOW_TYPES = {
  score: { output: "ScoreReport", input: ["Message", "LLMResponse", "Text"] },
  model: { output: "LLMResponse", input: ["Message", "Text", "ScoreReport", "Context", "Document", "DocumentSet", "JSON", "ToolResult"] },
  tool: { output: "ToolResult", input: ["Query", "Message", "Text", "Document", "DocumentSet", "Context", "JSON", "LLMResponse"] },
  transform: { output: "Text", input: ["JSON", "Text", "ScoreReport", "LLMResponse"] },
  condition: { output: "Boolean", input: ["Boolean", "Score", "ScoreReport", "Number", "Text"] },
  output: { output: "FinalOutput", input: ["LLMResponse", "Text", "ScoreReport", "Document", "JSON"] }
};

export const workflowOutputType = step => WORKFLOW_TYPES[step?.type]?.output || "Any";

export function collectIncludedWorkflowContext(step, context = {}) {
  return (Array.isArray(step?.include) ? step.include : [])
    .map(key => ({ key, value: pathValue(context, key) }))
    .filter(item => item.value !== undefined);
}

export function validateWorkflow(workflow) {
  if (!workflow || workflow.schemaVersion !== 1 || !Array.isArray(workflow.steps) || workflow.steps.length === 0) {
    throw new Error("Workflow invalide : schemaVersion 1 et steps sont requis.");
  }
  const ids = new Set();
  for (const step of workflow.steps) {
    if (!step || typeof step.id !== "string" || !step.id || ids.has(step.id)) {
      throw new Error("Chaque étape doit avoir un identifiant unique.");
    }
    ids.add(step.id);
    if (!ALLOWED_TYPES.has(step.type)) throw new Error("Type d’étape non autorisé : " + step.type);
    if (step.next && !Array.isArray(step.next) && typeof step.next !== "string") {
      throw new Error("La transition next doit être une chaîne ou une liste.");
    }
  }
  if (workflow.start && !ids.has(workflow.start)) throw new Error("Étape de départ inconnue : " + workflow.start);
  for (const step of workflow.steps) {
    const targets = [
      ...(Array.isArray(step.next) ? step.next : step.next ? [step.next] : []),
      ...(step.onTrue ? [step.onTrue] : []),
      ...(step.onFalse ? [step.onFalse] : []),
      ...(step.onError ? [step.onError] : [])
    ];
    for (const target of targets) if (!ids.has(target)) throw new Error("Transition vers une étape inconnue : " + target);
    const inputRef = String(step.input || "").split(".")[0];
    const source = workflow.steps.find(candidate => candidate.id === inputRef);
    if (source) {
      const produced = workflowOutputType(source);
      const accepted = WORKFLOW_TYPES[step.type]?.input || ["Any"];
      if (!accepted.includes(produced) && !accepted.includes("Any")) {
        throw new Error("Connexion incompatible : " + source.id + " produit " + produced + ", mais " + step.id + " attend " + accepted.join(" ou ") + ".");
      }
    }
    if (step.include !== undefined) {
      if (!Array.isArray(step.include) || step.include.some(id => !ids.has(String(id).split(".")[0]))) {
        throw new Error("La liste include de " + step.id + " contient une étape inconnue.");
      }
      for (const includedPath of step.include) {
        const includedId = String(includedPath).split(".")[0];
        const included = workflow.steps.find(candidate => candidate.id === includedId);
        const produced = workflowOutputType(included);
        const accepted = WORKFLOW_TYPES[step.type]?.input || ["Any"];
        if (!accepted.includes(produced) && !accepted.includes("Any")) {
          throw new Error("Donnée include incompatible : " + includedId + " produit " + produced + ", mais " + step.id + " ne l’accepte pas.");
        }
      }
    }
  }
  return true;
}

export function evaluateCondition(condition, context) {
  if (!condition) return true;
  const left = pathValue(context, condition.path);
  const right = condition.value;
  switch (condition.operator || "truthy") {
    case "eq": return left === right;
    case "neq": return left !== right;
    case "gt": return Number(left) > Number(right);
    case "gte": return Number(left) >= Number(right);
    case "lt": return Number(left) < Number(right);
    case "contains": return Array.isArray(left) ? left.includes(right) : String(left ?? "").includes(String(right));
    case "truthy": return !!left;
    default: throw new Error("Opérateur de condition interdit : " + condition.operator);
  }
}

export async function executeWorkflow(workflow, { context = {}, executors = {}, maxSteps = 32 } = {}) {
  validateWorkflow(workflow);
  const byId = new Map(workflow.steps.map(step => [step.id, step]));
  const trace = [];
  const values = clone(context);
  const visited = new Map();
  let current = workflow.start || workflow.steps[0]?.id;
  let steps = 0;
  while (current) {
    if (++steps > maxSteps) throw new Error("Limite d’étapes du workflow dépassée.");
    const step = byId.get(current);
    if (!step) throw new Error("Étape introuvable : " + current);
    const count = (visited.get(current) || 0) + 1;
    visited.set(current, count);
    if (count > 4) throw new Error("Boucle du workflow détectée à l’étape " + current + ".");
    if (step.enabled === false) {
      trace.push({ stepId: step.id, type: step.type, status: "skipped", reason: "disabled" });
      current = step.next || null;
      if (Array.isArray(current)) {
        const selected = current.find(target => byId.get(target)?.when ? evaluateCondition(byId.get(target).when, values) : true);
        current = selected || null;
      }
      continue;
    }
    let result = null;
    try {
      if (step.type === "condition") {
        result = evaluateCondition(step.condition, values);
        values[step.id] = result;
      } else {
        const executor = executors[step.type];
        if (typeof executor !== "function") throw new Error("Aucun exécuteur disponible pour " + step.type);
        const input = step.input ? pathValue(values, step.input) : values;
        result = await executor({ step: clone(step), input: clone(input), context: clone(values) });
        values[step.id] = clone(result);
      }
    } catch (cause) {
      const error = cause?.message || String(cause);
      trace.push({ stepId: step.id, type: step.type, status: "error", error });
      if (step.onError) {
        current = step.onError;
        continue;
      }
      throw Object.assign(new Error("Échec du workflow à l’étape " + step.id + " : " + error), { workflowTrace: trace });
    }
    trace.push({ stepId: step.id, type: step.type, status: "success", result: clone(result) });
    if (step.type === "condition") current = result ? (step.onTrue || step.next) : (step.onFalse || step.next);
    else current = step.next || null;
    if (Array.isArray(current)) {
      const selected = current.find(target => byId.get(target)?.when ? evaluateCondition(byId.get(target).when, values) : true);
      current = selected || null;
    }
  }
  return { values, trace };
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export const DEFAULT_WORKFLOW = deepFreeze({
  schemaVersion: 1,
  start: "score-user",
  steps: [
    { id: "score-user", type: "score", side: "user", input: "userMessage", next: "model" },
    { id: "model", type: "model", input: "userMessage", next: "score-assistant" },
    { id: "score-assistant", type: "score", side: "assistant", input: "model", next: "finalize" },
    { id: "finalize", type: "output", input: "model", include: ["score-user", "score-assistant"] }
  ]
});

export const workflowStorageKey = projectId => {
  if (!projectId) throw new Error("Identifiant de projet requis pour le workflow.");
  return "workflow:" + projectId;
};

export async function loadWorkflow(db, productId, projectId, fallback = DEFAULT_WORKFLOW) {
  const stored = await getSetting(db, productId, workflowStorageKey(projectId));
  const workflow = stored || clone(fallback);
  validateWorkflow(workflow);
  return clone(workflow);
}

export async function saveWorkflow(db, productId, projectId, workflow) {
  validateWorkflow(workflow);
  const snapshot = clone(workflow);
  await putSetting(db, productId, workflowStorageKey(projectId), snapshot, { projectId });
  return snapshot;
}
