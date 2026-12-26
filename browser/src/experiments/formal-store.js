import { getSetting, updateSetting } from "../storage/indexeddb.js";
import { applyExperimentCommand, createFormalExperimentState } from "./formal-model.js";

export const formalExperimentStorageKey = projectId => {
  if (typeof projectId !== "string" || !projectId.trim()) throw new TypeError("projectId must be a non-empty string.");
  return "formal-experiments:" + projectId;
};

export async function loadFormalExperimentState(db, productId, projectId) {
  return createFormalExperimentState(await getSetting(db, productId, formalExperimentStorageKey(projectId)));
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
    current => applyExperimentCommand(createFormalExperimentState(current), command),
    { projectId }
  );
  return createFormalExperimentState(record.value);
}
