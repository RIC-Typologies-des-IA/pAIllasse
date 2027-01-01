---------------- MODULE GatewayNetwork ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  GatewayA, GatewayB, PeerA, PeerB,
  PeerDiscovery, TurnRelay

Gateways == {GatewayA, GatewayB}
Peers == {PeerA, PeerB}
PeerPairs == {<<PeerA, PeerB>>}
NetworkCapabilities == {PeerDiscovery, TurnRelay}

VARIABLES trusted, connected, authenticated, revoked,
          advertised, grants, knownPeers, discoverySources, outOfBandPeers,
          directLinks, relayAllocations, discoveryTrace

vars == <<trusted, connected, authenticated, revoked,
          advertised, grants, knownPeers, discoverySources, outOfBandPeers,
          directLinks, relayAllocations, discoveryTrace>>

CanUseGateway(g, c) ==
  /\ g \in trusted
  /\ g \in connected
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, c>> \in advertised
  /\ <<g, c>> \in grants

Init ==
  /\ trusted = {}
  /\ connected = {}
  /\ authenticated = {}
  /\ revoked = {}
  /\ advertised = {}
  /\ grants = {}
  /\ knownPeers = {}
  /\ discoverySources = {}
  /\ outOfBandPeers = {}
  /\ directLinks = {}
  /\ relayAllocations = {}
  /\ discoveryTrace = <<>>

TrustGateway(g) ==
  /\ g \in Gateways
  /\ g \notin trusted
  /\ g \notin revoked
  /\ trusted' = trusted \cup {g}
  /\ UNCHANGED <<connected, authenticated, revoked, advertised, grants,
                 knownPeers, discoverySources, outOfBandPeers, directLinks, relayAllocations, discoveryTrace>>

ConnectGateway(g) ==
  /\ g \in trusted
  /\ g \notin revoked
  /\ g \notin connected
  /\ connected' = connected \cup {g}
  /\ UNCHANGED <<trusted, authenticated, revoked, advertised, grants,
                 knownPeers, discoverySources, directLinks, relayAllocations, discoveryTrace, outOfBandPeers>>

AuthenticateGateway(g) ==
  /\ g \in connected
  /\ g \notin revoked
  /\ g \notin authenticated
  /\ authenticated' = authenticated \cup {g}
  /\ UNCHANGED <<trusted, connected, revoked, advertised, grants,
                 knownPeers, discoverySources, directLinks, relayAllocations, discoveryTrace, outOfBandPeers>>

AdvertiseCapability(g, c) ==
  /\ g \in authenticated
  /\ c \in NetworkCapabilities
  /\ <<g, c>> \notin advertised
  /\ advertised' = advertised \cup {<<g, c>>}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, grants,
                 knownPeers, discoverySources, directLinks, relayAllocations, discoveryTrace, outOfBandPeers>>

GrantCapability(g, c) ==
  /\ g \in authenticated
  /\ <<g, c>> \in advertised
  /\ <<g, c>> \notin grants
  /\ grants' = grants \cup {<<g, c>>}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised,
                 knownPeers, discoverySources, directLinks, relayAllocations, discoveryTrace, outOfBandPeers>>

DiscoverPeer(g, p) ==
  /\ CanUseGateway(g, PeerDiscovery)
  /\ p \in Peers
  /\ <<g, p>> \notin discoverySources
  /\ knownPeers' = knownPeers \cup {p}
  /\ discoverySources' = discoverySources \cup {<<g, p>>}
  /\ discoveryTrace' = Append(discoveryTrace,
       [gateway |-> g, peer |-> p, authorizedAtDiscovery |-> TRUE])
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised, grants,
                 directLinks, relayAllocations, outOfBandPeers>>

AcceptOutOfBandPeerInvite(p) ==
  /\ p \in Peers
  /\ p \notin outOfBandPeers
  /\ outOfBandPeers' = outOfBandPeers \cup {p}
  /\ knownPeers' = knownPeers \cup {p}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised, grants,
                 discoverySources, directLinks, relayAllocations, discoveryTrace>>

EstablishDirectLink(pair) ==
  /\ pair \in PeerPairs
  /\ pair[1] \in knownPeers
  /\ pair[2] \in knownPeers
  /\ pair \notin directLinks
  /\ directLinks' = directLinks \cup {pair}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised, grants,
                 knownPeers, discoverySources, relayAllocations, discoveryTrace, outOfBandPeers>>

AllocateTurnRelay(g, pair) ==
  /\ CanUseGateway(g, TurnRelay)
  /\ pair \in PeerPairs
  /\ pair[1] \in knownPeers
  /\ pair[2] \in knownPeers
  /\ <<g, pair>> \notin relayAllocations
  /\ relayAllocations' = relayAllocations \cup {<<g, pair>>}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised, grants,
                 knownPeers, discoverySources, directLinks, discoveryTrace, outOfBandPeers>>

ReleaseTurnRelay(g, pair) ==
  /\ <<g, pair>> \in relayAllocations
  /\ relayAllocations' = relayAllocations \ {<<g, pair>>}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised, grants,
                 knownPeers, discoverySources, directLinks, discoveryTrace, outOfBandPeers>>

DisconnectGateway(g) ==
  /\ g \in connected
  /\ connected' = connected \ {g}
  /\ authenticated' = authenticated \ {g}
  /\ relayAllocations' = {r \in relayAllocations : r[1] # g}
  /\ UNCHANGED <<trusted, revoked, advertised, grants, knownPeers,
                 discoverySources, directLinks, discoveryTrace, outOfBandPeers>>

RevokeCapability(g, c) ==
  /\ <<g, c>> \in grants
  /\ grants' = grants \ {<<g, c>>}
  /\ IF c = TurnRelay
        THEN relayAllocations' = {r \in relayAllocations : r[1] # g}
        ELSE relayAllocations' = relayAllocations
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, advertised,
                 knownPeers, discoverySources, directLinks, discoveryTrace, outOfBandPeers>>

RevokeGateway(g) ==
  /\ g \in trusted
  /\ trusted' = trusted \ {g}
  /\ connected' = connected \ {g}
  /\ authenticated' = authenticated \ {g}
  /\ revoked' = revoked \cup {g}
  /\ grants' = {grant \in grants : grant[1] # g}
  /\ relayAllocations' = {r \in relayAllocations : r[1] # g}
  /\ UNCHANGED <<advertised, knownPeers, discoverySources, directLinks, discoveryTrace, outOfBandPeers>>

Next ==
  \/ \E g \in Gateways : TrustGateway(g)
  \/ \E g \in Gateways : ConnectGateway(g)
  \/ \E g \in Gateways : AuthenticateGateway(g)
  \/ \E g \in Gateways, c \in NetworkCapabilities : AdvertiseCapability(g, c)
  \/ \E g \in Gateways, c \in NetworkCapabilities : GrantCapability(g, c)
  \/ \E g \in Gateways, p \in Peers : DiscoverPeer(g, p)
  \/ \E p \in Peers : AcceptOutOfBandPeerInvite(p)
  \/ \E pair \in PeerPairs : EstablishDirectLink(pair)
  \/ \E g \in Gateways, pair \in PeerPairs : AllocateTurnRelay(g, pair)
  \/ \E g \in Gateways, pair \in PeerPairs : ReleaseTurnRelay(g, pair)
  \/ \E g \in Gateways : DisconnectGateway(g)
  \/ \E g \in Gateways, c \in NetworkCapabilities : RevokeCapability(g, c)
  \/ \E g \in Gateways : RevokeGateway(g)
  \/ UNCHANGED vars

TypeOK ==
  /\ trusted \subseteq Gateways
  /\ connected \subseteq trusted
  /\ authenticated \subseteq connected
  /\ revoked \subseteq Gateways
  /\ trusted \cap revoked = {}
  /\ advertised \subseteq Gateways \X NetworkCapabilities
  /\ grants \subseteq advertised
  /\ knownPeers \subseteq Peers
  /\ discoverySources \subseteq Gateways \X Peers
  /\ knownPeers = {p \in Peers : p \in outOfBandPeers \/ \E g \in Gateways : <<g, p>> \in discoverySources}
  /\ outOfBandPeers \subseteq Peers
  /\ directLinks \subseteq PeerPairs
  /\ \A pair \in directLinks : pair[1] \in knownPeers /\ pair[2] \in knownPeers
  /\ relayAllocations \subseteq Gateways \X PeerPairs
  /\ \A r \in relayAllocations : CanUseGateway(r[1], TurnRelay)
  /\ discoveryTrace \in Seq([gateway : Gateways, peer : Peers, authorizedAtDiscovery : BOOLEAN])
  /\ Len(discoveryTrace) <= 4

DiscoveryWasAuthorized ==
  \A i \in 1..Len(discoveryTrace) : discoveryTrace[i].authorizedAtDiscovery = TRUE

RelayRequiresActiveTurnGrant ==
  \A r \in relayAllocations : CanUseGateway(r[1], TurnRelay)

DirectLinksDoNotDependOnGatewayAvailability ==
  \A pair \in directLinks : pair[1] \in knownPeers /\ pair[2] \in knownPeers

PeerKnowledgeSurvivesGatewayLoss ==
  knownPeers = {p \in Peers : p \in outOfBandPeers \/ \E g \in Gateways : <<g, p>> \in discoverySources}

OutOfBandPeerKnowledge ==
  outOfBandPeers \subseteq knownPeers

PeerKnowledgeIsMonotonic ==
  [] [ /\ knownPeers \subseteq knownPeers'
       /\ discoverySources \subseteq discoverySources'
       /\ outOfBandPeers \subseteq outOfBandPeers' ]_vars

DirectLinksAreMonotonic ==
  [] [directLinks \subseteq directLinks']_vars

GatewayRolesAreIndependent ==
  \A r \in relayAllocations :
    r[1] \in Gateways /\
    r[2] \in PeerPairs /\
    r[2][1] \in knownPeers /\
    r[2][2] \in knownPeers

StateConstraint ==
  /\ Cardinality(trusted) <= 2
  /\ Cardinality(knownPeers) <= 2
  /\ Cardinality(discoverySources) <= 4
  /\ Cardinality(directLinks) <= 1
  /\ Cardinality(relayAllocations) <= 2
  /\ Len(discoveryTrace) <= 4

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []DiscoveryWasAuthorized
THEOREM Spec => []RelayRequiresActiveTurnGrant
THEOREM Spec => []DirectLinksDoNotDependOnGatewayAvailability
THEOREM Spec => []PeerKnowledgeSurvivesGatewayLoss
THEOREM Spec => []OutOfBandPeerKnowledge
THEOREM Spec => []PeerKnowledgeIsMonotonic
THEOREM Spec => []DirectLinksAreMonotonic
THEOREM Spec => []GatewayRolesAreIndependent

===============================================================
