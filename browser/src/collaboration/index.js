import * as Y from "yjs";

export { Y };
export { createInvitation, renewInvitation, encodeInvitationToken, parseInvitationToken, buildInvitationUrl, parseInvitationUrl } from "./invitation.js";
export { createNostrSignalingSession, NOSTR_SIGNAL_KIND, NOSTR_SIGNAL_PROTOCOL } from "./nostr-signaling.js";
export { createPeerSyncHub } from "./peer-sync.js";
export { createWebRtcMesh } from "./webrtc-mesh.js";
export { openSharedDocument, SHARED_UPDATE_TYPE, SHARED_UPDATE_VERSION } from "./shared-document.js";
export { createLocalParticipantIdentity, loadLocalParticipantIdentity, createProjectIdentity, loadProjectIdentity, createSessionIdentityProof, verifySessionIdentityProof, canonicalJson, signCanonicalPayload, verifyCanonicalPayload, isValidPublicKeyJwk, publicKeysEqual, participantIdentityId, renameParticipantIdentity, participantIdentityId, renameParticipantIdentity, participantIdentityId, renameParticipantIdentity } from "./identity-vault.js";
export { issueAccessGrant, verifyAccessGrant, issueAccessRevocation, verifyAccessRevocation, saveAccessGrant, saveAccessRevocation, loadProjectAccessRecords, authorizeProjectPeer, createProjectAccessPolicy } from "./access-policy.js";

export { createPresentationSession, createPresentationFollower } from "./presentation.js";

export { ensureMachineIdentity, renameMachine, machineIdForPublicKey, machineResourceId, inferenceEngineId, createMachineLinkRequest, approveMachineLinkRequest, acceptMachineLinkCertificate, loadLinkedParticipantIdentity, createMachineIdentityProof, verifyMachineIdentityProof } from "./machine-identity.js";

export { ensureMachineIdentity, renameMachine, machineIdForPublicKey, machineResourceId, inferenceEngineId, createMachineLinkRequest, approveMachineLinkRequest, acceptMachineLinkCertificate, loadLinkedParticipantIdentity, createMachineIdentityProof, verifyMachineIdentityProof } from "./machine-identity.js";

export { ensureMachineIdentity, renameMachine, machineIdForPublicKey, machineResourceId, inferenceEngineId, createMachineLinkRequest, approveMachineLinkRequest, acceptMachineLinkCertificate, loadLinkedParticipantIdentity, createMachineIdentityProof, verifyMachineIdentityProof } from "./machine-identity.js";
