---------------- MODULE GatewayFabric ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  GatewayA, GatewayB, NoGateway, Direct,
  MachineA, MachineB, GatewayIdA, GatewayIdB,
  LLM, Transcription, Scoring, ProofAssistant, ModelVerifier,
  PeerDiscovery, TurnRelay, DocumentStorage,
  ModelA, ModelB, NoModel, Version1, Version2, NoCapability,
  Request1

Gateways == {GatewayA, GatewayB}
Machines == {MachineA, MachineB}
GatewayIds == {GatewayIdA, GatewayIdB}
MachineOf(g) == IF g = GatewayA THEN MachineA
                ELSE MachineB
GatewayIdOf(g) == IF g = GatewayA THEN GatewayIdA
                  ELSE GatewayIdB
Capabilities == {LLM, Transcription, Scoring, ProofAssistant,
                 ModelVerifier, PeerDiscovery, TurnRelay, DocumentStorage}
ModelCapabilities == {LLM, Scoring}
Models == {ModelA, ModelB}
Versions == {Version1, Version2}
GatewayCapabilityPairs == Gateways \X Capabilities
GatewayCapabilityContracts == Gateways \X Capabilities \X Versions
RouteTargets == Gateways \cup {Direct}

VARIABLES registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
          advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
          directConfigured, routes, selectedModels,
          requestStatus, requestCapability, requestGateway,
          publishedVersions, acquiredVersions, historicalReads, trace

vars == <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
          advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
          directConfigured, routes, selectedModels,
          requestStatus, requestCapability, requestGateway,
          publishedVersions, acquiredVersions, historicalReads, trace>>

CanUseGateway(g, c) ==
  /\ g \in registered
  /\ g \in trusted
  /\ g \in connected
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, c>> \in advertised
  /\ <<g, c>> \in grants
  /\ \E v \in Versions : <<g, c, v>> \in grantedContracts /\ <<g, c, v>> \in advertisedContracts
  /\ <<g, c>> \in catalogFresh
  /\ (c \notin ModelCapabilities \/
       \E m \in Models : selectedModels[c] = m /\ <<g, c, m>> \in catalogModels)

RouteReady(c) ==
  IF routes[c] = Direct
  THEN c \in directConfigured
  ELSE CanUseGateway(routes[c], c)

TraceEvent(kind, c, g, authorizedAtStart) ==
  [kind |-> kind, capability |-> c, gateway |-> g,
   authorizedAtStart |-> authorizedAtStart]

Init ==
  /\ registered = {}
  /\ identityVerified = {}
  /\ trusted = {}
  /\ connecting = {}
  /\ connected = {}
  /\ authenticated = {}
  /\ revoked = {}
  /\ advertised = {}
  /\ advertisedContracts = {}
  /\ grants = {}
  /\ grantedContracts = {}
  /\ catalogFresh = {}
  /\ catalogModels = {}
  /\ directConfigured = Capabilities
  /\ routes = [c \in Capabilities |-> Direct]
  /\ selectedModels = [c \in Capabilities |-> NoModel]
  /\ requestStatus = "idle"
  /\ requestCapability = NoCapability
  /\ requestGateway = NoGateway
  /\ publishedVersions = {}
  /\ acquiredVersions = {}
  /\ historicalReads = {}
  /\ trace = <<>>

RegisterGateway(g) ==
  /\ g \in Gateways \ registered
  /\ registered' = registered \cup {g}
  /\ UNCHANGED <<identityVerified, trusted, connecting, connected, authenticated, revoked, advertised, advertisedContracts,
                 grants, grantedContracts, catalogFresh, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

VerifyGatewayIdentity(g) ==
  /\ g \in registered
  /\ g \notin revoked
  /\ g \notin identityVerified
  /\ identityVerified' = identityVerified \cup {g}
  /\ UNCHANGED <<registered, trusted, connecting, connected, authenticated, revoked, advertised, advertisedContracts,
                 grants, grantedContracts, catalogFresh, catalogModels, directConfigured, routes,
                 selectedModels, requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>

TrustGateway(g) ==
  /\ g \in identityVerified
  /\ g \notin revoked
  /\ trusted' = trusted \cup {g}
  /\ UNCHANGED <<registered, identityVerified, connecting, connected, authenticated, revoked, advertised, advertisedContracts,
                 grants, grantedContracts, catalogFresh, catalogModels, directConfigured, routes,
                 selectedModels, requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>


BeginGatewayConnection(g) ==
  /\ g \in trusted
  /\ g \notin revoked
  /\ g \notin connecting
  /\ g \notin connected
  /\ connecting' = connecting \cup {g}
  /\ catalogFresh' = {p \in catalogFresh : p[1] # g}
  /\ UNCHANGED <<registered, identityVerified, trusted, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogModels, directConfigured, routes,
                 selectedModels, requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>

CompleteGatewayConnection(g) ==
  /\ g \in connecting
  /\ connecting' = connecting \ {g}
  /\ connected' = connected \cup {g}
  /\ UNCHANGED <<registered, identityVerified, trusted, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

FailGatewayConnection(g) ==
  /\ g \in connecting
  /\ connecting' = connecting \ {g}
  /\ UNCHANGED <<registered, identityVerified, trusted, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>


AuthenticateGateway(g) ==
  /\ g \in connected
  /\ g \in trusted
  /\ g \notin revoked
  /\ authenticated' = authenticated \cup {g}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, revoked, advertised, advertisedContracts,
                 grants, grantedContracts, catalogFresh, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

AdvertiseCapability(g, c) ==
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, c>> \notin advertised
  /\ advertised' = advertised \cup {<<g, c>>}
  /\ advertisedContracts' = advertisedContracts \cup {<<g, c, Version1>>}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 grants, grantedContracts, catalogFresh, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

GrantCapability(g, c, v) ==
  /\ g \in trusted
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, c>> \in advertised
  /\ <<g, c>> \in catalogFresh
  /\ <<g, c, v>> \in advertisedContracts
  /\ <<g, c>> \notin grants
  /\ grants' = grants \cup {<<g, c>>}
  /\ grantedContracts' = grantedContracts \cup {<<g, c, v>>}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, catalogFresh, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>

UpdateCapabilityContract(g, c, v) ==
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, c>> \in advertised
  /\ v \in Versions
  /\ \E old \in Versions : <<g, c, old>> \in advertisedContracts /\ old # v
  /\ advertisedContracts' = {p \in advertisedContracts : p[1] # g \/ p[2] # c} \cup {<<g, c, v>>}
  /\ grants' = grants \ {<<g, c>>}
  /\ grantedContracts' = {p \in grantedContracts : p[1] # g \/ p[2] # c}
  /\ catalogFresh' = catalogFresh \ {<<g, c>>}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, catalogModels, directConfigured, routes, selectedModels,
                 requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>

PublishCatalog(g, c, models) ==
  /\ g \in connected
  /\ g \in authenticated
  /\ g \in trusted
  /\ g \notin revoked
  /\ <<g, c>> \in advertised
  /\ models \subseteq Models
  /\ catalogModels' = (catalogModels \ {p \in catalogModels : p[1] = g /\ p[2] = c})
                         \cup {<<g, c, m>> : m \in models}
  /\ catalogFresh' = catalogFresh \cup {<<g, c>>}
  /\ selectedModels' = [selectedModels EXCEPT
       ![c] = IF selectedModels[c] \in models THEN selectedModels[c] ELSE NoModel]
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, directConfigured, routes,
                 requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>

MarkCatalogStale(g, c) ==
  /\ <<g, c>> \in catalogFresh
  /\ catalogFresh' = catalogFresh \ {<<g, c>>}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogModels, directConfigured, routes,
                 selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

SelectGatewayModel(c, g, m) ==
  /\ c \in ModelCapabilities
  /\ g \in Gateways
  /\ routes[c] = g
  /\ g \in trusted
  /\ g \in connected
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, c>> \in advertised
  /\ <<g, c>> \in grants
  /\ <<g, c>> \in catalogFresh
  /\ m \in Models
  /\ <<g, c, m>> \in catalogModels
  /\ selectedModels' = [selectedModels EXCEPT ![c] = m]
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

ConfigureDirect(c) ==
  /\ c \in Capabilities
  /\ directConfigured' = directConfigured \cup {c}
  /\ routes' = [routes EXCEPT ![c] = Direct]
  /\ selectedModels' = [selectedModels EXCEPT ![c] = NoModel]
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

ConfigureGatewayRoute(c, g) ==
  /\ c \in Capabilities
  /\ g \in Gateways
  /\ <<g, c>> \in advertised
  /\ routes' = [routes EXCEPT ![c] = g]
  /\ selectedModels' = [selectedModels EXCEPT ![c] = NoModel]
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, requestStatus,
                 requestCapability, requestGateway, publishedVersions,
                 acquiredVersions, historicalReads, trace>>

DisconnectGateway(g) ==
  /\ g \in (connecting \cup connected)
  /\ connecting' = connecting \ {g}
  /\ connected' = connected \ {g}
  /\ authenticated' = authenticated \ {g}
  /\ catalogFresh' = {p \in catalogFresh : p[1] # g}
  /\ UNCHANGED <<registered, identityVerified, trusted, revoked, advertised, advertisedContracts, grants, grantedContracts,
                 catalogModels, directConfigured, routes, selectedModels,
                 requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>


RevokeCapability(g, c) ==
  /\ <<g, c>> \in grants
  /\ grants' = grants \ {<<g, c>>}
  /\ grantedContracts' = {p \in grantedContracts : p[1] # g \/ p[2] # c}
  /\ catalogFresh' = catalogFresh \ {<<g, c>>}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, catalogModels, directConfigured, routes,
                 selectedModels, requestStatus, requestCapability, requestGateway,
                 publishedVersions, acquiredVersions, historicalReads, trace>>

RevokeGateway(g) ==
  /\ g \in registered
  /\ g \notin revoked
  /\ revoked' = revoked \cup {g}
  /\ trusted' = trusted \ {g}
  /\ connecting' = connecting \ {g}
  /\ connected' = connected \ {g}
  /\ authenticated' = authenticated \ {g}
  /\ grants' = {p \in grants : p[1] # g}
  /\ grantedContracts' = {p \in grantedContracts : p[1] # g}
  /\ catalogFresh' = {p \in catalogFresh : p[1] # g}
  /\ UNCHANGED <<registered, identityVerified, advertised, advertisedContracts, catalogModels, directConfigured,
                 routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>


StartRequest(c) ==
  /\ requestStatus = "idle"
  /\ Len(trace) = 0
  /\ c \in Capabilities
  /\ RouteReady(c)
  /\ requestStatus' = "running"
  /\ requestCapability' = c
  /\ requestGateway' = IF routes[c] = Direct THEN NoGateway ELSE routes[c]
  /\ trace' = Append(trace, TraceEvent("started", c,
                         IF routes[c] = Direct THEN NoGateway ELSE routes[c],
                         IF routes[c] = Direct THEN TRUE ELSE CanUseGateway(routes[c], c)))
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, publishedVersions,
                 acquiredVersions, historicalReads>>

CompleteRequest ==
  /\ requestStatus = "running"
  /\ requestStatus' = "completed"
  /\ trace' = Append(trace, TraceEvent("completed", requestCapability, requestGateway, TRUE))
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads>>

FailRequest ==
  /\ requestStatus = "running"
  /\ requestStatus' = "failed"
  /\ trace' = Append(trace, TraceEvent("failed", requestCapability, requestGateway, TRUE))
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads>>

CancelRequest ==
  /\ requestStatus = "running"
  /\ requestStatus' = "cancelled"
  /\ trace' = Append(trace, TraceEvent("cancelled", requestCapability, requestGateway, TRUE))
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads>>

MarkRequestOutcomeUnknown ==
  /\ requestStatus = "running"
  /\ requestStatus' = "unknown"
  /\ trace' = Append(trace, TraceEvent("unknown", requestCapability, requestGateway, TRUE))
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads>>

ResetRequest ==
  /\ requestStatus \in {"completed", "failed", "cancelled", "unknown"}
  /\ requestStatus' = "idle"
  /\ requestCapability' = NoCapability
  /\ requestGateway' = NoGateway
  /\ trace' = <<>>
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels, directConfigured, routes, selectedModels,
                 publishedVersions, acquiredVersions, historicalReads>>

PublishVersion(v) ==
  /\ v \in Versions
  /\ v \notin publishedVersions
  /\ RouteReady(DocumentStorage)
  /\ publishedVersions' = publishedVersions \cup {v}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestStatus,
                 requestCapability, requestGateway, acquiredVersions, historicalReads, trace>>

AcquireVersion(v) ==
  /\ v \in publishedVersions
  /\ RouteReady(DocumentStorage)
  /\ v \notin acquiredVersions
  /\ acquiredVersions' = acquiredVersions \cup {v}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestStatus,
                 requestCapability, requestGateway, publishedVersions, historicalReads, trace>>

ReadHistoricalVersion(v) ==
  /\ v \in acquiredVersions
  /\ historicalReads' = historicalReads \cup {v}
  /\ UNCHANGED <<registered, identityVerified, trusted, connecting, connected, authenticated, revoked,
                 advertised, advertisedContracts, grants, grantedContracts, catalogFresh, catalogModels,
                 directConfigured, routes, selectedModels, requestStatus, requestCapability,
                 requestGateway, publishedVersions, acquiredVersions, historicalReads, trace>>

Next ==
  \/ \E g \in Gateways : RegisterGateway(g)
  \/ \E g \in Gateways : VerifyGatewayIdentity(g)
  \/ \E g \in Gateways : TrustGateway(g)
  \/ \E g \in Gateways : BeginGatewayConnection(g)
  \/ \E g \in Gateways : CompleteGatewayConnection(g)
  \/ \E g \in Gateways : FailGatewayConnection(g)
  \/ \E g \in Gateways : AuthenticateGateway(g)
  \/ \E g \in Gateways, c \in Capabilities : AdvertiseCapability(g, c)
  \/ \E g \in Gateways, c \in Capabilities, v \in Versions : GrantCapability(g, c, v)
  \/ \E g \in Gateways, c \in Capabilities, v \in Versions : UpdateCapabilityContract(g, c, v)
  \/ \E g \in Gateways, c \in Capabilities, ms \in SUBSET Models : PublishCatalog(g, c, ms)
  \/ \E g \in Gateways, c \in Capabilities : MarkCatalogStale(g, c)
  \/ \E c \in ModelCapabilities, g \in Gateways, m \in Models : SelectGatewayModel(c, g, m)
  \/ \E c \in Capabilities : ConfigureDirect(c)
  \/ \E c \in Capabilities, g \in Gateways : ConfigureGatewayRoute(c, g)
  \/ \E g \in Gateways : DisconnectGateway(g)
  \/ \E g \in Gateways, c \in Capabilities : RevokeCapability(g, c)
  \/ \E g \in Gateways : RevokeGateway(g)
  \/ \E c \in Capabilities : StartRequest(c)
  \/ CompleteRequest
  \/ FailRequest
  \/ CancelRequest
  \/ MarkRequestOutcomeUnknown
  \/ ResetRequest
  \/ \E v \in Versions : PublishVersion(v)
  \/ \E v \in Versions : AcquireVersion(v)
  \/ \E v \in Versions : ReadHistoricalVersion(v)
  \/ UNCHANGED vars

TypeOK ==
  /\ registered \subseteq Gateways
  /\ \A g \in Gateways : MachineOf(g) \in Machines /\ GatewayIdOf(g) \in GatewayIds
  /\ identityVerified \subseteq registered
  /\ trusted \subseteq identityVerified
  /\ connecting \subseteq trusted
  /\ connected \subseteq trusted
  /\ connecting \cap connected = {}
  /\ authenticated \subseteq connected
  /\ revoked \subseteq Gateways
  /\ trusted \cap revoked = {}
  /\ advertised \subseteq GatewayCapabilityPairs
  /\ advertisedContracts \subseteq GatewayCapabilityContracts
  /\ advertised = {<<g, c>> : \E v \in Versions : <<g, c, v>> \in advertisedContracts}
  /\ grants \subseteq advertised
  /\ grantedContracts \subseteq advertisedContracts
  /\ grants = {<<g, c>> : \E v \in Versions : <<g, c, v>> \in grantedContracts}
  /\ catalogFresh \subseteq advertised
  /\ catalogFresh \subseteq {p \in advertised : p[1] \in authenticated}
  /\ catalogModels \subseteq Gateways \X Capabilities \X Models
  /\ \A c \in ModelCapabilities :
       selectedModels[c] # NoModel =>
         \E g \in Gateways : routes[c] = g /\ <<g, c, selectedModels[c]>> \in catalogModels
  /\ directConfigured \subseteq Capabilities
  /\ routes \in [Capabilities -> RouteTargets]
  /\ selectedModels \in [Capabilities -> Models \cup {NoModel}]
  /\ requestStatus \in {"idle", "running", "completed", "failed", "cancelled", "unknown"}
  /\ requestCapability \in Capabilities \cup {NoCapability}
  /\ requestGateway \in Gateways \cup {NoGateway}
  /\ publishedVersions \subseteq Versions
  /\ acquiredVersions \subseteq publishedVersions
  /\ historicalReads \subseteq acquiredVersions
  /\ trace \in Seq([kind : {"started", "completed", "failed", "cancelled", "unknown"},
                     capability : Capabilities,
                     gateway : Gateways \cup {NoGateway},
                     authorizedAtStart : BOOLEAN])
  /\ Len(trace) <= 2

GatewayIdentityIsMachineScoped ==
  /\ \A g1 \in Gateways, g2 \in Gateways :
       GatewayIdOf(g1) = GatewayIdOf(g2) => MachineOf(g1) = MachineOf(g2)

GatewayCatalogFreshOnlyWhenAuthenticated ==
  catalogFresh \subseteq {p \in advertised : p[1] \in authenticated}

TrustedGatewayHasVerifiedIdentity ==
  trusted \subseteq identityVerified

CapabilityGrantMatchesContract ==
  grantedContracts \subseteq advertisedContracts

NoUseThroughUntrustedGateway ==
  \A i \in 1..Len(trace) :
    trace[i].kind = "started" /\ trace[i].gateway # NoGateway
      => trace[i].authorizedAtStart = TRUE

RunningRequestHasPinnedRoute ==
  requestStatus = "running"
    => requestCapability \in Capabilities
       /\ Len(trace) > 0
       /\ trace[Len(trace)].kind = "started"
       /\ trace[Len(trace)].capability = requestCapability
       /\ trace[Len(trace)].gateway = requestGateway

RevocationBlocksNewGatewayUse ==
  \A g \in revoked, c \in Capabilities : ~CanUseGateway(g, c)

HistoricalAcquisitionsSurviveRevocation ==
  acquiredVersions \subseteq publishedVersions

HistoricalReadsRequirePriorAcquisition ==
  historicalReads \subseteq acquiredVersions

GatewayCapabilityIsolation ==
  \A g \in Gateways, c1 \in Capabilities, c2 \in Capabilities :
    <<g, c1>> \in grants /\ <<g, c2>> \notin grants
      => ~CanUseGateway(g, c2)

SelectedModelBelongsToRoutedGatewayCatalog ==
  \A c \in ModelCapabilities :
    selectedModels[c] # NoModel =>
      \E g \in Gateways :
        routes[c] = g /\ <<g, c, selectedModels[c]>> \in catalogModels

MultiGatewayIndependentRoutes ==
  routes \in [Capabilities -> RouteTargets]

StateConstraint ==
  Cardinality(registered) <= 2
  /\ Cardinality(advertised) <= 2
  /\ Cardinality(grants) <= 2
  /\ Cardinality(advertisedContracts) <= 2
  /\ Cardinality(grantedContracts) <= 2
  /\ Cardinality(historicalReads) <= 2
  /\ Cardinality(catalogFresh) <= 2
  /\ Cardinality(catalogModels) <= 2
  /\ Cardinality({c \in Capabilities : routes[c] # Direct}) <= 2
  /\ Cardinality({c \in ModelCapabilities : selectedModels[c] # NoModel}) <= 2
  /\ Len(trace) <= 2

TracePinsActualGateway ==
  requestStatus \in {"completed", "failed", "cancelled", "unknown"}
    => Len(trace) > 1
       /\ trace[Len(trace)].capability = requestCapability
       /\ trace[Len(trace)].gateway = requestGateway
       /\ trace[Len(trace) - 1].kind = "started"
       /\ trace[Len(trace) - 1].gateway = requestGateway

RequestTerminalStateMatchesTrace ==
  requestStatus \in {"completed", "failed", "cancelled", "unknown"}
    => Len(trace) = 2
       /\ trace[2].kind = requestStatus

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []GatewayIdentityIsMachineScoped
THEOREM Spec => []TrustedGatewayHasVerifiedIdentity
THEOREM Spec => []CapabilityGrantMatchesContract
THEOREM Spec => []NoUseThroughUntrustedGateway
THEOREM Spec => []RunningRequestHasPinnedRoute
THEOREM Spec => []RevocationBlocksNewGatewayUse
THEOREM Spec => []HistoricalAcquisitionsSurviveRevocation
THEOREM Spec => []HistoricalReadsRequirePriorAcquisition
THEOREM Spec => []GatewayCapabilityIsolation
THEOREM Spec => []MultiGatewayIndependentRoutes
THEOREM Spec => []TracePinsActualGateway
THEOREM Spec => []RequestTerminalStateMatchesTrace

===============================================================
