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
  createProjectAccessPolicy
} from "../collaboration/access-policy.js";
import { createNostrSignalingSession } from "../collaboration/nostr-signaling.js";
import { openCollaborativeBlockDocumentRoom } from "./collaborative-room.js";
import { createBlock, createBlockDocument } from "./block-model.js";

export const DEFAULT_PROJECT_ROLES = Object.freeze([
  Object.freeze({ id: "owner", label: "Propriétaire", permissions: Object.freeze(["read", "write", "invite", "manage_members"]) }),
  Object.freeze({ id: "editor", label: "Éditeur", permissions: Object.freeze(["read", "write", "comment"]) }),
  Object.freeze({ id: "viewer", label: "Lecteur", permissions: Object.freeze(["read"]) })
]);

const PROJECT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
const RESOURCE_ID = "main-document";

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
  return project;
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
    localRoleId: "owner",
    createdAt: timestamp,
    updatedAt: timestamp
  };
  await putProject(database, productId, project);
  return project;
}

export async function listLocalProjects(database, productId) {
  return listProjects(database, productId);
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
  lifetimeSeconds = 86400
} = {}) {
  const project = requireProject(await getProject(database, productId, projectId));
  const ownerIdentity = await loadProjectIdentity(database, productId, projectId);
  if (!ownerIdentity || !publicKeysEqual(ownerIdentity.publicKey, project.ownerPublicKey)) {
    throw new Error("Seule l'identité propriétaire locale peut inviter des participants.");
  }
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
  const invitation = createInvitation({ projectId, relays: project.relays, lifetimeSeconds });
  const url = buildInvitationUrl(baseUrl, invitation);
  await saveAccessGrant(database, productId, grant);
  return {
    invitation,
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
    localRoleId: checked.roleId,
    accessGrant: grant,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await putProject(database, productId, project);
  return { project, invitation };
}

export async function openLocalProjectRoom(database, productId, projectId, {
  invitation = null,
  iceServers = [],
  onPeerState = () => {},
  onError = () => {},
  onPersistenceError = () => {}
} = {}) {
  const project = requireProject(await getProject(database, productId, projectId));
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
  try {
    signaling = await createNostrSignalingSession({
      relays: invite.relays,
      projectId,
      inviteSecret: invite.secret,
      onError
    });
  } finally {
    // The rendezvous secret is a one-shot input; do not retain it after setup,
    // including when relay initialization fails.
    invite.secret.fill(0);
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
  const initialDocument = isOwner && !project.documentInitialized
    ? createBlockDocument({
      id: projectId + ":" + RESOURCE_ID,
      title: project.title,
      blocks: [createBlock("paragraph", { text: "Commencez à rédiger le document partagé…" })]
    }) : null;
  try {
    const room = await openCollaborativeBlockDocumentRoom({
      database,
      productId,
      projectId,
      resourceId: RESOURCE_ID,
      verifiedLocalAccess: { allowed: true, roleId: project.localRoleId, permissions: collaborationPermissions },
      signaling,
      authorizePeer,
      identityProofProvider,
      accessGrant,
      iceServers,
      initialDocument,
      onPersistenceError,
      onPeerState,
      onError
    });
    if (initialDocument) {
      await room.flush();
      await putProject(database, productId, {
        ...project, documentInitialized: true, updatedAt: new Date().toISOString()
      });
    }
    return room;
  } catch (error) {
    signaling.close();
    throw error;
  }
}
