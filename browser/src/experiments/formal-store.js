import { getSetting, updateSetting } from "../storage/indexeddb.js";
import { applyExperimentCommand, createFormalExperimentState, validateFormalExperimentState } from "./formal-model.js";

export const formalExperimentStorageKey = projectId => {
  if (typeof projectId !== "string" || !projectId.trim()) throw new TypeError("projectId must be a non-empty string.");
  return "formal-experiments:" + projectId;
};

function assertProductScope(state, productId) {
  for (const revision of state.configurationRevisions) {
    const scopedProductId = revision.productContext?.productId;
    if (scopedProductId && scopedProductId !== productId) {
      throw new Error("Configuration revision belongs to a different product scope.");
    }
  }
  for (const run of state.runs) {
    const scopedProductId = run.productContext?.productId;
    if (scopedProductId && scopedProductId !== productId) {
      throw new Error("Run belongs to a different product scope.");
    }
  }
  return state;
}

export async function loadFormalExperimentState(db, productId, projectId) {
  const state = createFormalExperimentState(await getSetting(db, productId, formalExperimentStorageKey(projectId)));
  validateFormalExperimentState(state);
  return assertProductScope(state, productId);
}

/**
 * Dispatches a domain command inside one IndexedDB readwrite transaction.
 * Concurrent tabs therefore serialize state transitions instead of overwriting
 * each other's aggregate state. The reducer remains pure and validates before
 * the transaction commits.
 */
export async function dispatchFormalExperimentCommand(db, productId, projectId, command) {
  const key = formalExperimentStorageKey(projectId);
  const record = await updateSetting(
    db,
    productId,
    key,
    current => assertProductScope(applyExperimentCommand(createFormalExperimentState(current), command), productId),
    { projectId }
  );
  return createFormalExperimentState(record.value);
}


function canonicalCommand(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalCommand).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalCommand(value[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function migrationFingerprint(value) {
  const input = canonicalCommand(value);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return "fnv1a32:" + (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Atomically commits a previously dry-run migration plan to the dedicated
 * formal aggregate. Historical storage is never read for writing or deleted.
 * A stale base is rejected; an already committed identical batch is a no-op.
 */
export async function dispatchLegacyMigrationPlan(db, productId, projectId, plan) {
  if (!plan || plan.schemaVersion !== 1 || plan.mode !== "approved-plan-dry-run") {
    throw new TypeError("A validated legacy migration dry-run plan is required.");
  }
  if (plan.source?.productId !== productId || plan.source?.projectId !== projectId) {
    throw new Error("Migration plan product/project scope does not match the target storage scope.");
  }
  if (!Array.isArray(plan.commands) || !plan.commands.length) {
    throw new Error("Migration plan has no commands to commit.");
  }
  if (!plan.validation?.valid || !plan.validation.resultingStateFingerprint) {
    throw new Error("Migration plan has not passed its in-memory formal validation.");
  }
  for (const command of plan.commands) {
    if (!command.idempotencyKey) throw new Error("Every migration command must carry an idempotency key.");
  }

  const key = formalExperimentStorageKey(projectId);
  const record = await updateSetting(db, productId, key, current => {
    let state = createFormalExperimentState(current);
    validateFormalExperimentState(state);
    assertProductScope(state, productId);

    const existing = plan.commands.map(command =>
      state.idempotency.find(entry => entry.id === command.idempotencyKey)
    );
    const alreadyApplied = existing.filter(Boolean).length;
    if (alreadyApplied === plan.commands.length) {
      for (let index = 0; index < plan.commands.length; index++) {
        if (existing[index].commandCanonical !== canonicalCommand(plan.commands[index])) {
          throw new Error("A migration idempotency key was reused for a different command.");
        }
      }
      return state;
    }
    if (alreadyApplied !== 0) {
      throw new Error("A partial migration batch is present; refusing to guess or continue it.");
    }
    if (migrationFingerprint(state) !== plan.source.baseStateFingerprint
      || canonicalCommand(state) !== plan.source.baseStateCanonical) {
      throw new Error("Formal experiment state changed after the migration preview; rebuild the plan.");
    }

    for (const command of plan.commands) state = applyExperimentCommand(state, command);
    validateFormalExperimentState(state);
    assertProductScope(state, productId);
    if (migrationFingerprint(state) !== plan.validation.resultingStateFingerprint
      || canonicalCommand(state) !== canonicalCommand(plan.validation.resultingState)) {
      throw new Error("Committed migration result differs from the validated dry-run result.");
    }
    return state;
  }, { projectId });
  return createFormalExperimentState(record.value);
}
