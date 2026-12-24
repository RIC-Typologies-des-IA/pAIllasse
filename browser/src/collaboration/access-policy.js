import { addOperation, getOperation, listOperations } from "../storage/indexeddb.js";
import {
  canonicalJson, isValidPublicKeyJwk, publicKeysEqual,
  signCanonicalPayload, verifyCanonicalPayload, verifySessionIdentityProof
} from "./identity-vault.js";

const ID_PATTERN = /^[a-z0-9][a-z0-9.-]{0,127}$/;
const PERMISSION_PATTERN = /^[a-z][a-z0-9:_-]{0,63}$/;

function requireRoles(roles) {
  if (!Array.isArray(roles) || roles.length === 0) throw new TypeError("La politique doit définir des rôles.");
  const ids = new Set();
  return roles.map(role => {
    if (!role || typeof role !== "object" || !ID_PATTERN.test(role.id) ||
        typeof role.label !== "string" || !role.label.trim() ||
        !Array.isArray(role.permissions) || role.permissions.length === 0 ||
        role.permissions.some(permission => typeof permission !== "string" || !PERMISSION_PATTERN.test(permission)) ||
        new Set(role.permissions).size !== role.permissions.length || ids.has(role.id)) {
      throw new TypeError("Définition de rôle invalide.");
    }
    ids.add(role.id);
    return { id: role.id, label: role.label, permissions: [...role.permissions].sort() };
  });
}

function roleById(roles, roleId) {
  return requireRoles(roles).find(role => role.id === roleId) || null;
}

function projectIdentityMatches(identity, projectId) {
  return identity?.kind === "project-owner" && identity.projectId === projectId &&
    identity.privateKey?.algorithm?.name === "ECDSA" && identity.privateKey?.usages?.includes("sign") &&
    isValidPublicKeyJwk(identity.publicKey);
}

function validatePermissions(permissions, role) {
  return Array.isArray(permissions) && permissions.length > 0 &&
    new Set(permissions).size === permissions.length &&
    permissions.every(permission => role.permissions.includes(permission));
}

export async function issueAccessGrant({
  projectIdentity, projectId, subjectPublicKey, roleId, roles,
  permissions, expiresAt = null, now = Date.now()
} = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Horodatage invalide.");
  if (!projectIdentityMatches(projectIdentity, projectId)) {
    throw new TypeError("L'identité propriétaire ne correspond pas au projet.");
  }
  if (!isValidPublicKeyJwk(subjectPublicKey)) throw new TypeError("Clé publique du participant invalide.");
  const role = roleById(roles, roleId);
  if (!role || roleId === "owner") throw new TypeError("Le rôle à attribuer est absent ou réservé au propriétaire.");
  const selectedPermissions = permissions === undefined ? role.permissions : [...permissions].sort();
  if (!validatePermissions(selectedPermissions, role)) {
    throw new TypeError("Les permissions du grant dépassent celles du rôle configuré.");
  }
  if (expiresAt !== null && (!Number.isSafeInteger(expiresAt) || expiresAt <= now)) {
    throw new TypeError("Expiration du grant invalide.");
  }
  const grant = {
    version: 1, kind: "project-access-grant",
    grantId: globalThis.crypto.randomUUID(), projectId, subjectPublicKey,
    roleId, permissions: selectedPermissions, issuedAt: now, expiresAt,
    issuerPublicKey: projectIdentity.publicKey
  };
  return { ...grant, signature: await signCanonicalPayload(projectIdentity.privateKey, grant) };
}

export async function verifyAccessGrant(grant, {
  projectId, ownerPublicKey, roles, now = Date.now()
} = {}) {
  try {
    if (!Number.isSafeInteger(now) || now < 0 ||
        !grant || grant.version !== 1 || grant.kind !== "project-access-grant" ||
        typeof grant.grantId !== "string" || !grant.grantId ||
        grant.projectId !== projectId || !isValidPublicKeyJwk(grant.subjectPublicKey) ||
        !isValidPublicKeyJwk(ownerPublicKey) ||
        !publicKeysEqual(grant.issuerPublicKey, ownerPublicKey) ||
        !Number.isSafeInteger(grant.issuedAt) || grant.issuedAt > now + 30000 ||
        (grant.expiresAt !== null && (!Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= now))) {
      return { valid: false, reason: "invalid-grant-fields" };
    }
    const role = roleById(roles, grant.roleId);
    if (!role || grant.roleId === "owner" || !validatePermissions(grant.permissions, role)) {
      return { valid: false, reason: "invalid-grant-role-or-permissions" };
    }
    const { signature, ...payload } = grant;
    if (!await verifyCanonicalPayload(ownerPublicKey, payload, signature)) {
      return { valid: false, reason: "invalid-grant-signature" };
    }
    return {
      valid: true, grantId: grant.grantId, roleId: grant.roleId,
      permissions: [...grant.permissions], subjectPublicKey: grant.subjectPublicKey
    };
  } catch {
    return { valid: false, reason: "invalid-grant" };
  }
}

export async function issueAccessRevocation({
  projectIdentity, projectId, grant, reason = "", now = Date.now()
} = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("Horodatage invalide.");
  if (!projectIdentityMatches(projectIdentity, projectId) ||
      !grant || grant.projectId !== projectId || typeof grant.grantId !== "string" ||
      !isValidPublicKeyJwk(grant.subjectPublicKey)) {
    throw new TypeError("Le grant à révoquer ne correspond pas au projet.");
  }
  if (typeof reason !== "string" || reason.length > 256) throw new TypeError("Motif de révocation invalide.");
  const revocation = {
    version: 1, kind: "project-access-revocation",
    revocationId: globalThis.crypto.randomUUID(), projectId, grantId: grant.grantId,
    subjectPublicKey: grant.subjectPublicKey, revokedAt: now, reason,
    issuerPublicKey: projectIdentity.publicKey
  };
  return { ...revocation, signature: await signCanonicalPayload(projectIdentity.privateKey, revocation) };
}

export async function verifyAccessRevocation(revocation, {
  projectId, ownerPublicKey, now = Date.now()
} = {}) {
  if (!revocation || revocation.version !== 1 ||
      revocation.kind !== "project-access-revocation" ||
      revocation.projectId !== projectId ||
      typeof revocation.revocationId !== "string" ||
      typeof revocation.grantId !== "string" ||
      !isValidPublicKeyJwk(revocation.subjectPublicKey) ||
      !isValidPublicKeyJwk(ownerPublicKey) ||
      !publicKeysEqual(revocation.issuerPublicKey, ownerPublicKey) ||
      !Number.isSafeInteger(revocation.revokedAt) || revocation.revokedAt > now + 30000 ||
      typeof revocation.reason !== "string" || revocation.reason.length > 256) return false;
  const { signature, ...payload } = revocation;
  return verifyCanonicalPayload(ownerPublicKey, payload, signature);
}

async function appendAccessOperation(database, productId, operation) {
  try {
    await addOperation(database, productId, operation);
    return true;
  } catch (error) {
    const existing = await getOperation(database, productId, operation.opId);
    if (existing && existing.type === operation.type &&
        canonicalJson(existing.record) === canonicalJson(operation.record)) return false;
    throw new Error("Conflit lors de l'enregistrement d'une opération d'accès.", { cause: error });
  }
}

export async function saveAccessGrant(database, productId, grant) {
  if (!grant || grant.kind !== "project-access-grant") throw new TypeError("Grant invalide.");
  return appendAccessOperation(database, productId, {
    opId: "access:grant:" + grant.grantId, projectId: grant.projectId,
    createdAt: grant.issuedAt, type: "access.grant", version: 1, record: grant
  });
}

export async function saveAccessRevocation(database, productId, revocation) {
  if (!revocation || revocation.kind !== "project-access-revocation") throw new TypeError("Révocation invalide.");
  return appendAccessOperation(database, productId, {
    opId: "access:revocation:" + revocation.revocationId, projectId: revocation.projectId,
    createdAt: revocation.revokedAt, type: "access.revocation", version: 1, record: revocation
  });
}

export async function loadProjectAccessRecords(database, productId, projectId) {
  const operations = await listOperations(database, productId, projectId);
  return {
    grants: operations.filter(operation => operation?.type === "access.grant" && operation.record?.projectId === projectId)
      .map(operation => operation.record),
    revocations: operations.filter(operation => operation?.type === "access.revocation" && operation.record?.projectId === projectId)
      .map(operation => operation.record)
  };
}

export async function authorizeProjectPeer({
  database, productId, projectId, ownerPublicKey, roles, peerId, context, now = Date.now()
} = {}) {
  const proofResult = await verifySessionIdentityProof(context?.identityProof, {
    projectId, sessionPublicKey: peerId,
    signalingSessionId: context?.signalingSessionId, now
  });
  if (!proofResult.valid) return { allowed: false, reason: proofResult.reason };

  const roleList = requireRoles(roles);
  if (publicKeysEqual(proofResult.identityPublicKey, ownerPublicKey)) {
    const ownerRole = roleList.find(role => role.id === "owner");
    if (!ownerRole) return { allowed: false, reason: "owner-role-not-configured" };
    return {
      allowed: true, roleId: ownerRole.id, permissions: [...ownerRole.permissions],
      identityPublicKey: proofResult.identityPublicKey
    };
  }

  const grantResult = await verifyAccessGrant(context.accessGrant, {
    projectId, ownerPublicKey, roles: roleList, now
  });
  if (!grantResult.valid) return { allowed: false, reason: grantResult.reason };
  if (!publicKeysEqual(grantResult.subjectPublicKey, proofResult.identityPublicKey)) {
    return { allowed: false, reason: "grant-subject-mismatch" };
  }

  const records = await loadProjectAccessRecords(database, productId, projectId);
  for (const revocation of records.revocations) {
    if (revocation.grantId !== grantResult.grantId) continue;
    if (await verifyAccessRevocation(revocation, { projectId, ownerPublicKey, now })) {
      return { allowed: false, reason: "grant-revoked" };
    }
  }
  return {
    allowed: true, roleId: grantResult.roleId, permissions: grantResult.permissions,
    identityPublicKey: proofResult.identityPublicKey, grantId: grantResult.grantId
  };
}

export function createProjectAccessPolicy({ database, productId, projectId, ownerPublicKey, roles } = {}) {
  requireRoles(roles);
  if (!database || typeof productId !== "string" || !productId || typeof projectId !== "string" || !isValidPublicKeyJwk(ownerPublicKey)) {
    throw new TypeError("Base locale, projet et clé propriétaire requis pour la politique d'accès.");
  }
  return ({ peerId, context }) => authorizeProjectPeer({
    database, productId, projectId, ownerPublicKey, roles, peerId, context
  });
}
