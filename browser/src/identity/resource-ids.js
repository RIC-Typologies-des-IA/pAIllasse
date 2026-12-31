const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const MACHINE_ID_PATTERN = /^machine:[a-f0-9]{64}$/;

export function machineResourceId(machineId, resourceKind, localId) {
  if (typeof machineId !== "string" || !MACHINE_ID_PATTERN.test(machineId) ||
      !["engine", "profile", "gateway", "tool", "runtime", "device-resource"].includes(resourceKind) ||
      typeof localId !== "string" || !ID_PATTERN.test(localId)) {
    throw new TypeError("Identité de ressource machine invalide.");
  }
  return resourceKind + ":" + machineId + ":" + localId;
}

export function inferenceEngineId(machineId, localProfileId) {
  return machineResourceId(machineId, "engine", localProfileId);
}
