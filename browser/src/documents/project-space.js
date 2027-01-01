import { putProject, getProject, listProjects } from "../storage/indexeddb.js";
import {
  createProjectIdentity, loadProjectIdentity,
  createLocalParticipantIdentity, loadLocalParticipantIdentity,
  createSessionIdentityProof, publicKeysEqual, isValidPublicKeyJwk
} from "../collaboration/identity-vault.js";
import {
  createInvitation, buildInvitationUrl, parseInvitationUrl
} from "../collaboration/invitation.js";
import {
  issueAccessGrant, verifyAccessGrant, saveAccessGrant,
  issueAccessRevocation, verifyAccessRevocation, saveAccessRevocation,
  loadProjectAccessRecords, createProjectAccessPolicy
} from "../collaboration/access-policy.js";
import { createNostrSignalingSession } from "../collaboration/nostr-signaling.js";
import { createWebRtcMesh } from "../collaboration/webrtc-mesh.js";
import { createProjectPresentationTransport } from "../collaboration/project-presentation-transport.js";
import { openCollaborativeBlockDocumentRoom } from "./collaborative-room.js";
import { createBlock, createBlockDocument } from "./block-model.js";
import { createProjectCatalogDocument } from "./project-catalog.js";

export const DEFAULT_PROJECT_ROLES = Object.freeze([
  Object.freeze({ id: "owner", label: "Propriétaire", permissions: Object.freeze(["read", "write", "invite", "manage_members", "present"]) }),
  Object.freeze({ id: "editor", label: "Éditeur", permissions: Object.freeze(["read", "write", "comment"]) }),
  Object.freeze({ id: "presenter", label: "Présentateur", permissions: Object.freeze(["read", "present"]) }),
  Object.freeze({ id: "viewer", label: "Lecteur", permissions: Object.freeze(["read"]) })
]);

const PROJECT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const RESOURCE_ID = "main-document";
export const PROJECT_CATALOG_RESOURCE_ID = "project-catalog";

function requireText(value, label, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " doit contenir entre 1 et " + max + " caractères.");
  }
  return value.trim();
}

function requireProject(project) {
  if (!project || !PROJECT_ID.test(project.id) ||
      typeof project.title !== "string" || !project.title.trim() ||
      !Array.isArray(project.roles) || !Array.isArray(project.relays) ||
      !project.ownerPublicKey) {
    throw new Error("La configuration locale du projet est absente ou invalide.");
  }

  const roleIds = new Set();
  const roles = project.roles.map(role => {
    if (!role || typeof role.id !== "string" || !role.id ||
        typeof role.label !== "string" || !Array.isArray(role.permissions) ||
        role.permissions.some(permission => typeof permission !== "string") ||
        new Set(role.permissions).size !== role.permissions.length || roleIds.has(role.id)) {
      throw new Error("La définition d'un rôle de projet est invalide.");
    }
    roleIds.add(role.id);
    return { ...role, permissions: [...role.permissions] };
  });

  const ownerRole = roles.find(role => role.id === "owner");
  if (!ownerRole || !ownerRole.permissions.includes("read") || !ownerRole.permissions.includes("write")) {
    throw new Error("Le rôle propriétaire doit conserver les permissions read et write.");
  }
  if (!ownerRole.permissions.includes("present")) ownerRole.permissions.push("present");

  const presenterRole = roles.find(role => role.id === "presenter");
  if (presenterRole) {
    presenterRole.label = "Présentateur";
    presenterRole.permissions = ["read", "present"];
  } else {
    roles.push({ id: "presenter", label: "Présentateur", permissions: ["read", "present"] });
  }
  return { ...project, roles };
}

function normalizeProjectRelays(relays) {
  if (!Array.isArray(relays) || relays.length === 0 || relays.length > 8) {
    throw new TypeError("Configurez entre un et huit relais Nostr.");
  }
  const normalized = relays.map(value => {
    let url;
    try { url = new URL(value); } catch { throw new TypeError("URL de relais Nostr invalide."); }
    if (url.protocol !== "wss:" || url.username || url.password || url.hash) {
      throw new TypeError("Les relais de projet doivent utiliser WSS sans identifiants.");
    }
    return url.href.replace(/\/$/, "");
  });
  if (new Set(normalized).size !== normalized.length) {
    throw new TypeError("Les relais de projet doivent être uniques.");
  }
  return normalized;
}

function copyRoles() {
  return DEFAULT_PROJECT_ROLES.map(role => ({
    id: role.id, label: role.label, permissions: [...role.permissions]
  }));
}

export async function createLocalProject(database, productId, {
  title, description = "", relays, id = crypto.randomUUID()
} = {}) {
  const projectTitle = requireText(title, "Le nom du projet");
  const projectDescription = typeof description === "string" ? description.trim().slice(0, 2000) : "";
  if (!PROJECT_ID.test(id)) throw new TypeError("Identifiant de projet invalide.");
  const relayList = normalizeProjectRelays(relays);
  const identity = await createProjectIdentity(database, productId, id);
  const timestamp = new Date().toISOString();
  const project = {
    id,
    title: projectTitle,
    description: projectDescription,
    ownerPublicKey: identity.publicKey,
    roles: copyRoles(),
    relays: relayList,
    documentResourceId: RESOURCE_ID,
    documentInitialized: false,
    catalogInitialized: false,
    localRoleId: "owner",
    createdAt: timestamp,
    updatedAt: timestamp
  };
  await putProject(database, productId, project);
  return project;
}

export async function listLocalProjects(database, productId) {
  const projects = await listProjects(database, productId);
  return projects.map(requireProject);
}

export async function createProjectRoomInvitation(database, productId, projectId, {
  lifetimeSeconds = 86400
} = {}) {
  const project = requireProject(await getProject(database, productId, projectId));
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  if (!ownerIdentity || !publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey)) {
    throw new Error("Seule l'identité propriétaire locale peut ouvrir la salle du projet.");
  }
  return createInvitation({ projectId, relays: project.relays, lifetimeSeconds });
}

export async function createProjectSharePackage(database, productId, projectId, {
  participantPublicKey,
  baseUrl,
  roleId = "editor",
  lifetimeSeconds = 86400,
  invitation = null
} = {}) {
  const project = requireProject(await getProject(database, productId, projectId));
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  if (!ownerIdentity || !publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey)) {
    throw new Error("Seule l'identité propriétaire locale peut inviter des participants.");
  }
  const roomInvitation = invitation || createInvitation({ projectId, relays: project.relays, lifetimeSeconds });
  if (roomInvitation.projectId !== projectId ||
      !(roomInvitation.secret instanceof Uint8Array) || roomInvitation.secret.byteLength !== 32 ||
      !Number.isSafeInteger(roomInvitation.expiresAt) || roomInvitation.expiresAt <= Date.now() ||
      JSON.stringify(normalizeProjectRelays(roomInvitation.relays)) !== JSON.stringify(normalizeProjectRelays(project.relays))) {
    throw new Error("L'invitation de salle est invalide, expirée ou appartient à un autre projet.");
  }
  const url = buildInvitationUrl(baseUrl, roomInvitation);
  let subject;
  try { subject = typeof participantPublicKey === "string" ? JSON.parse(participantPublicKey) : participantPublicKey; }
  catch { throw new TypeError("La clé publique du participant doit être un objet JWK JSON."); }
  const grant = await issueAccessGrant({
    projectIdentity: ownerIdentity,
    projectId,
    subjectPublicKey: subject,
    roleId,
    roles: project.roles
  });
  await saveAccessGrant(database, productId, grant);
  return {
    invitation: roomInvitation,
    grant,
    url,
    packageText: JSON.stringify({ invitationUrl: url, accessGrant: grant }, null, 2)
  };
}

export async function acceptProjectSharePackage(database, productId, packageText) {
  if (typeof packageText !== "string" || packageText.length > 32_000) {
    throw new TypeError("Le paquet d'invitation est absent ou trop volumineux.");
  }
  let payload;
  try { payload = JSON.parse(packageText); }
  catch { throw new TypeError("Le paquet d'invitation doit être un JSON valide."); }
  const invitation = parseInvitationUrl(payload?.invitationUrl);
  const grant = payload?.accessGrant;
  if (!grant || grant.projectId !== invitation.projectId ||
      !isValidPublicKeyJwk(grant.issuerPublicKey)) {
    throw new Error("Le grant ne correspond pas au projet invité.");
  }
  const roles = copyRoles();
  const checked = await verifyAccessGrant(grant, {
    projectId: invitation.projectId,
    ownerPublicKey: grant.issuerPublicKey,
    roles
  });
  if (!checked.valid) throw new Error("Le grant d'accès est invalide : " + checked.reason + ".");
  const identity = await createLocalParticipantIdentity(database, productId);
  if (!publicKeysEqual(identity.publicKey, checked.subjectPublicKey)) {
    throw new Error("Cette invitation a été émise pour une autre identité participante.");
  }
  const existing = await getProject(database, productId, invitation.projectId);
  if (existing && !publicKeysEqual(existing.ownerPublicKey, grant.issuerPublicKey)) {
    throw new Error("Un projet portant cet identifiant existe déjà avec une autre identité propriétaire.");
  }
  await saveAccessGrant(database, productId, grant);
  const project = {
    id: invitation.projectId,
    title: existing?.title || "Projet partagé",
    description: existing?.description || "",
    ownerPublicKey: grant.issuerPublicKey,
    roles,
    relays: invitation.relays,
    documentResourceId: RESOURCE_ID,
    documentInitialized: true,
    catalogInitialized: false,
    localRoleId: checked.roleId,
    accessGrant: grant,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await putProject(database, productId, project);
  return { project, invitation };
}

async function verifyProjectGrantIncludingExpired(grant, project) {
  const expired = Number.isSafeInteger(grant?.expiresAt) && grant.expiresAt <= Date.now();
  const verificationTime = expired ? grant.expiresAt - 1 : Date.now();
  const checked = await verifyAccessGrant(grant, {
    projectId: project.id,
    ownerPublicKey: project.ownerPublicKey,
    roles: project.roles,
    now: verificationTime
  });
  return { checked, expired };
}

export async function listProjectMembers(database, productId, projectId) {
  const project = requireProject(await getProject(database, productId, projectId));
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  if (!ownerIdentity || !publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey)) {
    throw new Error("Seule l'identité propriétaire locale peut administrer les membres.");
  }
  const records = await loadProjectAccessRecords(database, productId, projectId);
  const revocations = [];
  for (const revocation of records.revocations) {
    if (await verifyAccessRevocation(revocation, {
      projectId, ownerPublicKey: project.ownerPublicKey
    })) revocations.push(revocation);
  }
  const members = [];
  for (const grant of records.grants) {
    const { checked, expired } = await verifyProjectGrantIncludingExpired(grant, project);
    const revocation = revocations.find(item => item.grantId === grant.grantId);
    const status = revocation ? "revoked" :
      checked.valid && expired ? "expired" :
      checked.valid ? "active" : "invalid";
    members.push({
      grantId: grant.grantId,
      roleId: grant.roleId,
      permissions: [...(grant.permissions || [])],
      subjectPublicKey: grant.subjectPublicKey,
      issuedAt: grant.issuedAt,
      expiresAt: grant.expiresAt,
      status,
      revocation
    });
  }
  return members.sort((left, right) =>
    String(right.issuedAt).localeCompare(String(left.issuedAt)) ||
    left.grantId.localeCompare(right.grantId)
  );
}

export async function revokeProjectMember(database, productId, projectId, grantId, {
  reason = "Révocation par le propriétaire"
} = {}) {
  const project = requireProject(await getProject(database, productId, projectId));
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  if (!ownerIdentity || !publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey)) {
    throw new Error("Seule l'identité propriétaire locale peut révoquer un accès.");
  }
  if (typeof grantId !== "string" || !grantId.trim()) throw new TypeError("Identifiant de grant requis.");
  const records = await loadProjectAccessRecords(database, productId, projectId);
  const grant = records.grants.find(item => item.grantId === grantId);
  if (!grant) throw new Error("Grant de participant introuvable.");
  const { checked } = await verifyProjectGrantIncludingExpired(grant, project);
  if (!checked.valid) throw new Error("Le grant du participant est invalide et ne peut pas être révoqué.");
  for (const existing of records.revocations) {
    if (existing.grantId === grantId && await verifyAccessRevocation(existing, {
      projectId, ownerPublicKey: project.ownerPublicKey
    })) return { revoked: false, revocation: existing };
  }
  const revocation = await issueAccessRevocation({
    projectIdentity: ownerIdentity, projectId, grant, reason
  });
  await saveAccessRevocation(database, productId, revocation);
  return { revoked: true, revocation };
}

export async function openLocalProjectRoom(database, productId, projectId, {
  invitation = null,
  resourceId = RESOURCE_ID,
  initialDocument: suppliedInitialDocument = null,
  iceServers = [],
  onPeerState = () => {},
  onPeerPresence = () => {},
  onError = () => {},
  onPersistenceError = () => {}
} = {}) {
  const storedProject = await getProject(database, productId, projectId);
  const project = requireProject(storedProject);
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  const isOwner = Boolean(ownerIdentity && publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey));
  const participantIdentity = isOwner ? ownerIdentity : await loadLocalParticipantIdentity(database, productId);
  if (!participantIdentity) throw new Error("Identité participante locale introuvable.");
  let accessGrant = null;
  let permissions;
  if (isOwner) {
    permissions = project.roles.find(role => role.id === "owner")?.permissions || [];
  } else {
    accessGrant = project.accessGrant;
    const checked = await verifyAccessGrant(accessGrant, {
      projectId, ownerPublicKey: project.ownerPublicKey, roles: project.roles
    });
    if (!checked.valid || !publicKeysEqual(checked.subjectPublicKey, participantIdentity.publicKey)) {
      throw new Error("L'accès local au projet n'est plus valide : " + (checked.reason || "identité différente") + ".");
    }
    permissions = checked.permissions;
  }
  const invite = invitation;
  if (!invite || invite.projectId !== projectId || !(invite.secret instanceof Uint8Array)) {
    throw new Error("Créez ou acceptez un lien d'invitation valide avant d'ouvrir la salle.");
  }
  let signaling;
  const signalingSecret = invite.secret.slice();
  try {
    signaling = await createNostrSignalingSession({
      relays: invite.relays,
      projectId,
      inviteSecret: signalingSecret,
      onError
    });
  } finally {
    signalingSecret.fill(0);
  }
  const identityProofProvider = context => createSessionIdentityProof({
    identity: participantIdentity,
    projectId,
    sessionPublicKey: context.sessionPublicKey,
    signalingSessionId: context.signalingSessionId
  });
  const projectPolicy = createProjectAccessPolicy({
    database, productId, projectId,
    ownerPublicKey: project.ownerPublicKey,
    roles: project.roles
  });
  const collaborationPermissions = permissions.filter(permission =>
    permission === "read" || permission === "write"
  );
  const authorizePeer = async context => {
    const decision = await projectPolicy(context);
    if (decision?.allowed !== true) return decision;
    return {
      ...decision,
      permissions: (decision.permissions || []).filter(permission =>
        permission === "read" || permission === "write"
      )
    };
  };
  if (typeof resourceId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(resourceId)) {
    signaling.close();
    throw new TypeError("Identifiant de ressource documentaire invalide.");
  }
  let initialDocument = suppliedInitialDocument;
  if (resourceId === PROJECT_CATALOG_RESOURCE_ID && isOwner && !project.catalogInitialized) {
    initialDocument = createProjectCatalogDocument({
      projectId, projectTitle: project.title, mainResourceId: RESOURCE_ID
    });
  } else if (resourceId === project.documentResourceId && isOwner && !project.documentInitialized && !initialDocument) {
    initialDocument = createBlockDocument({
      id: projectId + ":" + resourceId,
      title: project.title,
      blocks: [createBlock("paragraph", { text: "Commencez à rédiger le document partagé…" })]
    });
  }
  if (initialDocument && !permissions.includes("write")) {
    signaling.close();
    throw new Error("La permission write est requise pour initialiser une ressource documentaire.");
  }
  if (initialDocument && initialDocument.id !== projectId + ":" + resourceId) {
    signaling.close();
    throw new Error("Le document initial ne correspond pas à la ressource demandée.");
  }
  try {
    const room = await openCollaborativeBlockDocumentRoom({
      database,
      productId,
      projectId,
      resourceId,
      verifiedLocalAccess: { allowed: true, roleId: project.localRoleId, permissions: collaborationPermissions },
      signaling,
      authorizePeer,
      identityProofProvider,
      accessGrant,
      iceServers,
      initialDocument,
      onPersistenceError,
      onPeerState,
      onPeerPresence,
      onError
    });
    if (initialDocument) {
      await room.flush();
      const updates = resourceId === PROJECT_CATALOG_RESOURCE_ID
        ? { catalogInitialized: true }
        : resourceId === project.documentResourceId ? { documentInitialized: true } : {};
      if (Object.keys(updates).length) {
        await putProject(database, productId, {
          ...storedProject, ...updates, updatedAt: new Date().toISOString()
        });
      }
    }
    return room;
  } catch (error) {
    signaling.close();
    throw error;
  }
}

/** Open a project-wide presentation mesh with its own Nostr scope and DataChannel. */
export async function openLocalProjectPresentationRoom(database, productId, projectId, {
  invitation = null,
  iceServers = [],
  onPeerState = () => {},
  onError = () => {},
  onSnapshot = () => {}
} = {}) {
  const storedProject = await getProject(database, productId, projectId);
  const project = requireProject(storedProject);
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  const isOwner = Boolean(ownerIdentity && publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey));
  const participantIdentity = isOwner
    ? ownerIdentity
    : await loadLocalParticipantIdentity(database, productId);

  if (!participantIdentity) {
    throw new Error("Identité participante locale introuvable.");
  }

  let accessGrant = null;
  let permissions = [];
  if (isOwner) {
    permissions = project.roles.find(role => role.id === "owner")?.permissions || [];
  } else {
    accessGrant = project.accessGrant;
    const checked = await verifyAccessGrant(accessGrant, {
      projectId,
      ownerPublicKey: project.ownerPublicKey,
      roles: project.roles
    });
    if (!checked.valid || !publicKeysEqual(checked.subjectPublicKey, participantIdentity.publicKey)) {
      throw new Error("L'accès local au projet n'est plus valide : " +
        (checked.reason || "identité différente") + ".");
    }

    const records = await loadProjectAccessRecords(database, productId, projectId);
    for (const revocation of records.revocations) {
      if (revocation.grantId === accessGrant.grantId &&
          await verifyAccessRevocation(revocation, {
            projectId,
            ownerPublicKey: project.ownerPublicKey
          })) {
        throw new Error("Le grant de ce projet a été révoqué.");
      }
    }
    permissions = checked.permissions;
  }

  if (!permissions.includes("read")) {
    throw new Error("La permission read est requise pour rejoindre une présentation.");
  }
  if (!invitation || invitation.projectId !== projectId) {
    throw new Error("L'invitation de présentation ne correspond pas au projet.");
  }
  if (!(invitation.secret instanceof Uint8Array) || invitation.secret.byteLength !== 32) {
    throw new Error("Le secret de l'invitation de présentation est invalide.");
  }
  if (!Number.isSafeInteger(invitation.expiresAt) || invitation.expiresAt <= Date.now()) {
    throw new Error("L'invitation de présentation est expirée ou sans date d'expiration valide.");
  }
  const invitationRelays = normalizeProjectRelays(invitation.relays);
  const projectRelays = normalizeProjectRelays(project.relays);
  if (JSON.stringify(invitationRelays) !== JSON.stringify(projectRelays)) {
    throw new Error("Les relais de l'invitation ne correspondent pas aux relais du projet.");
  }

  const signalingSecret = invitation.secret.slice();
  let signaling;
  try {
    signaling = await createNostrSignalingSession({
      relays: invitation.relays,
      projectId,
      scope: "presentation",
      inviteSecret: signalingSecret,
      onError
    });
  } finally {
    signalingSecret.fill(0);
  }

  try {
    const identityProofProvider = context => createSessionIdentityProof({
      identity: participantIdentity,
      projectId,
      sessionPublicKey: context.sessionPublicKey,
      signalingSessionId: context.signalingSessionId
    });
    const authorizePeer = createProjectAccessPolicy({
      database,
      productId,
      projectId,
      ownerPublicKey: project.ownerPublicKey,
      roles: project.roles
    });
    const transport = createProjectPresentationTransport({
      signaling,
      projectId,
      meshFactory: createWebRtcMesh,
      authorizePeer,
      identityProofProvider,
      accessGrant,
      localPermissions: permissions,
      iceServers,
      onPeerState,
      onError,
      onSnapshot
    });

    try {
      await transport.start();
      return transport;
    } catch (error) {
      await transport.close();
      throw error;
    }
  } catch (error) {
    signaling.close();
    throw error;
  }
}
