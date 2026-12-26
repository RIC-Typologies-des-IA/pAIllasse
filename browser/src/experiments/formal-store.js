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
