# Project presentation transport

The project presentation transport is a separate, ephemeral collaboration plane.
It does not reuse the Yjs document synchronization channel. It derives a distinct
Nostr topic and encryption key from the invitation secret using the
`presentation` scope.

## Boundaries

- Nostr is used only for encrypted rendezvous and WebRTC offer/answer/ICE signaling.
- Document and presentation rendezvous derive distinct encrypted topics from the same
  invitation secret (`collaboration` legacy default versus `presentation` scope),
  preventing independent meshes from consuming each other's SDP/ICE messages.
- Presentation snapshots and intents travel on the dedicated
  `paillasse-presentation-v1` WebRTC DataChannel.
- The presentation mesh advertises only `webrtc-project-presentation-v1`; the
  document mesh separately advertises synchronization and ephemeral-presence
  capabilities. A peer must negotiate a capability intersection before a mesh
  accepts its offer.
- Document updates remain on `paillasse-sync-v1` and are handled by the
  collaborative block-document session.
- The transport accepts only peers authenticated by the existing signed
  session-identity proof and project access-grant/revocation policy.
- Invitation expiry is enforced when a package is accepted. An already-accepted
  local room secret remains usable; signed grant expiry and revocation govern
  subsequent peer authorization.
- `read` is required to join and follow. `present` is a distinct capability
  required to start, control, or accept co-presentation. Read-only participants
  receive snapshots but cannot issue presentation commands or accept promotion.
- The project owner has `present`; the dedicated `presenter` role grants
  `read` and `present` without granting document write access.
- Existing project records are normalized in memory when loaded. This adds the
  owner capability and presenter role without rewriting existing IndexedDB data.

## State and protocol

The existing transport-independent `createPresentationSession` remains the
authoritative state machine. A coordinator serializes commands and publishes
snapshots. Remote presenters send intents; they never apply unsequenced state.
Snapshots are filtered by coordinator identity, epoch, sequence and active
session status. Co-presenter promotion requires explicit acceptance, and
handoff increments the epoch.

Presentation state is constrained to the active project. Only the project's
main document resource may be referenced. Personal view IDs, anchors and
foreign resource IDs are rejected. No document content, conversation IDs or
personal workspace state is sent by this transport.

## Current acceptance boundary

The deterministic transport tests exercise the separate channel, scoped Nostr
topics, signed-role capability checks, reader-only following, co-presenter
acceptance, command sequencing, coordinator disconnect and private resource
filtering. A Chromium smoke test uses two independent BrowserContexts and a
deterministic Nostr relay to exercise real WebRTC DataChannels, co-presentation,
accepted handoff, sequenced scroll and session end. This validates independent browser storage and peer connections,
but it does not prove connectivity across public networks,
NAT traversal, relay reliability, or browser lifecycle recovery. Those require
independent-browser/device tests with real signaling relays and suitable ICE
servers before multi-device production readiness can be claimed.
