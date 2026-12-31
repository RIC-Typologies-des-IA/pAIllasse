import { loadPeerDiscoveryConfiguration, loadTurnRelayConfiguration } from "../gateways/network-capabilities.js";
import { createNostrSignalingSession } from "./nostr-signaling.js";
import { createWebRtcMesh } from "./webrtc-mesh.js";

/**
 * Open the encrypted Nostr rendezvous session using the independently routed
 * peer-discovery capability. Discovery configuration is validated and remains
 * an ephemeral runtime input; it is not copied into project documents.
 */
export async function createGatewayBackedNostrSignalingSession({
  router,
  ...signalingOptions
} = {}) {
  const discovery = await loadPeerDiscoveryConfiguration(router);
  const signaling = await createNostrSignalingSession({
    ...signalingOptions,
    relays: discovery.relays
  });
  return Object.freeze({
    ...signaling,
    discoveryExpiresAt: discovery.expiresAt
  });
}

/**
 * Create a WebRTC mesh that obtains short-lived TURN credentials from the
 * separately routed turn-relay capability for each new peer connection.
 * Static STUN entries may be supplied alongside the ephemeral TURN entries.
 */
export function createGatewayBackedWebRtcMesh({
  router,
  signaling,
  iceServers = [],
  useTurnRelay = false,
  ...meshOptions
} = {}) {
  if (!router || typeof router.invoke !== "function") {
    throw new TypeError("Un routeur de capacités pAIllasse est requis.");
  }
  if (!Array.isArray(iceServers)) throw new TypeError("iceServers doit être un tableau.");
  if (typeof useTurnRelay !== "boolean") throw new TypeError("useTurnRelay doit être booléen.");
  return createWebRtcMesh({
    ...meshOptions,
    signaling,
    iceServers,
    ...(useTurnRelay ? {
      iceServersProvider: async () => {
        const turn = await loadTurnRelayConfiguration(router);
        return [...iceServers, ...turn.iceServers];
      }
    } : {})
  });
}
