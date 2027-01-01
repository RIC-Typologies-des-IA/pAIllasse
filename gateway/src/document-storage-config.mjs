import { resolve } from "node:path";

export function buildDocumentStorageConfig(config, configDirectory) {
  if (config === undefined || config === null) return null;
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      typeof config.directory !== "string" || !config.directory.trim() ||
      !Array.isArray(config.grants) || config.grants.length < 1 || config.grants.length > 10_000) {
    throw new Error("documentStorage doit déclarer un répertoire et une liste explicite de grants.");
  }
  const grants = config.grants.map(grant => {
    if (!grant || typeof grant !== "object" || Array.isArray(grant) ||
        typeof grant.projectId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(grant.projectId) ||
        typeof grant.resourceId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(grant.resourceId) ||
        typeof grant.identityId !== "string" || !grant.identityId.trim() || grant.identityId.length > 256 ||
        !Array.isArray(grant.permissions) || grant.permissions.length < 1 ||
        grant.permissions.some(permission => !["read", "write"].includes(permission)) ||
        new Set(grant.permissions).size !== grant.permissions.length) {
      throw new Error("Grant documentStorage invalide : projet, ressource, identité et permissions read/write sont requis.");
    }
    return Object.freeze({
      projectId: grant.projectId, resourceId: grant.resourceId,
      identityId: grant.identityId, permissions: Object.freeze([...grant.permissions])
    });
  });
  return Object.freeze({
    rootDirectory: resolve(configDirectory, config.directory),
    authorize: async ({ principal, projectId, resourceId, operation }) => {
      const permission = operation === "store-object" ? "write" : operation === "read-object" ? "read" : null;
      return grants.some(grant => grant.projectId === projectId &&
        grant.resourceId === resourceId && grant.identityId === principal.identityId &&
        permission && grant.permissions.includes(permission));
    }
  });
}
