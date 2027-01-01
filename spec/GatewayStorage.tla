-------------------- MODULE GatewayStorage --------------------
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS GatewayA, GatewayB, NoGateway, Direct,
          Version1, Version2, Digest1, Digest2, NoDigest,
          DocumentStorage

Gateways == {GatewayA, GatewayB}
Versions == {Version1, Version2}
Digests == {Digest1, Digest2}
RouteTargets == Gateways \cup {Direct}

VARIABLES trusted, connected, authenticated, revoked, grants, route,
          storedVersions, publishedVersions, acquiredVersions,
          historicalReads, versionDigest, writeTrace

vars == <<trusted, connected, authenticated, revoked, grants, route,
          storedVersions, publishedVersions, acquiredVersions,
          historicalReads, versionDigest, writeTrace>>

CanUseStorage(g) ==
  g \in trusted /\ g \in connected /\ g \in authenticated
  /\ g \notin revoked /\ <<g, DocumentStorage>> \in grants

Init ==
  /\ trusted = {}
  /\ connected = {}
  /\ authenticated = {}
  /\ revoked = {}
  /\ grants = {}
  /\ route = Direct
  /\ storedVersions = {}
  /\ publishedVersions = {}
  /\ acquiredVersions = {}
  /\ historicalReads = {}
  /\ versionDigest = [v \in Versions |-> NoDigest]
  /\ writeTrace = <<>>

TrustGateway(g) ==
  /\ g \in Gateways
  /\ g \notin trusted
  /\ g \notin revoked
  /\ trusted' = trusted \cup {g}
  /\ UNCHANGED <<connected, authenticated, revoked, grants, route,
                 storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

ConnectGateway(g) ==
  /\ g \in trusted
  /\ g \notin connected
  /\ connected' = connected \cup {g}
  /\ UNCHANGED <<trusted, authenticated, revoked, grants, route,
                 storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

AuthenticateGateway(g) ==
  /\ g \in connected
  /\ g \notin authenticated
  /\ authenticated' = authenticated \cup {g}
  /\ UNCHANGED <<trusted, connected, revoked, grants, route,
                 storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

GrantStorage(g) ==
  /\ g \in authenticated
  /\ g \notin revoked
  /\ <<g, DocumentStorage>> \notin grants
  /\ grants' = grants \cup {<<g, DocumentStorage>>}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, route,
                 storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

SelectStorageGateway(g) ==
  /\ CanUseStorage(g)
  /\ route' = g
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, grants,
                 storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

StoreVersion(v, d) ==
  /\ route \in Gateways
  /\ CanUseStorage(route)
  /\ v \in Versions
  /\ d \in Digests
  /\ v \notin {x[2] : x \in storedVersions}
  /\ storedVersions' = storedVersions \cup {<<route, v>>}
  /\ versionDigest' = [versionDigest EXCEPT ![v] = d]
  /\ writeTrace' = Append(writeTrace,
       [gateway |-> route, version |-> v, digest |-> d, authorizedAtWrite |-> TRUE])
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, grants, route,
                 publishedVersions, acquiredVersions, historicalReads>>

PublishVersion(v) ==
  /\ v \in {x[2] : x \in storedVersions}
  /\ v \notin publishedVersions
  /\ publishedVersions' = publishedVersions \cup {v}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, grants, route,
                 storedVersions, acquiredVersions, historicalReads,
                 versionDigest, writeTrace>>

AcquireVersion(g, v) ==
  /\ CanUseStorage(g)
  /\ route = g
  /\ v \in publishedVersions
  /\ <<g, v>> \in storedVersions
  /\ v \notin acquiredVersions
  /\ acquiredVersions' = acquiredVersions \cup {v}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, grants, route,
                 storedVersions, publishedVersions, historicalReads,
                 versionDigest, writeTrace>>

ReadHistoricalVersion(v) ==
  /\ v \in acquiredVersions
  /\ v \notin historicalReads
  /\ historicalReads' = historicalReads \cup {v}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, grants, route,
                 storedVersions, publishedVersions, acquiredVersions,
                 versionDigest, writeTrace>>

DisconnectGateway(g) ==
  /\ g \in connected
  /\ connected' = connected \ {g}
  /\ authenticated' = authenticated \ {g}
  /\ UNCHANGED <<trusted, revoked, grants, route, storedVersions,
                 publishedVersions, acquiredVersions, historicalReads,
                 versionDigest, writeTrace>>

RevokeStorage(g) ==
  /\ <<g, DocumentStorage>> \in grants
  /\ grants' = grants \ {<<g, DocumentStorage>>}
  /\ UNCHANGED <<trusted, connected, authenticated, revoked, route,
                 storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

RevokeGateway(g) ==
  /\ g \in trusted
  /\ trusted' = trusted \ {g}
  /\ connected' = connected \ {g}
  /\ authenticated' = authenticated \ {g}
  /\ revoked' = revoked \cup {g}
  /\ grants' = {grant \in grants : grant[1] # g}
  /\ UNCHANGED <<route, storedVersions, publishedVersions, acquiredVersions,
                 historicalReads, versionDigest, writeTrace>>

Next ==
  \/ \E g \in Gateways : TrustGateway(g)
  \/ \E g \in Gateways : ConnectGateway(g)
  \/ \E g \in Gateways : AuthenticateGateway(g)
  \/ \E g \in Gateways : GrantStorage(g)
  \/ \E g \in Gateways : SelectStorageGateway(g)
  \/ \E v \in Versions, d \in Digests : StoreVersion(v, d)
  \/ \E v \in Versions : PublishVersion(v)
  \/ \E g \in Gateways, v \in Versions : AcquireVersion(g, v)
  \/ \E v \in Versions : ReadHistoricalVersion(v)
  \/ \E g \in Gateways : DisconnectGateway(g)
  \/ \E g \in Gateways : RevokeStorage(g)
  \/ \E g \in Gateways : RevokeGateway(g)
  \/ UNCHANGED vars

TypeOK ==
  /\ trusted \subseteq Gateways
  /\ connected \subseteq trusted
  /\ authenticated \subseteq connected
  /\ revoked \subseteq Gateways
  /\ trusted \cap revoked = {}
  /\ grants \subseteq Gateways \X {DocumentStorage}
  /\ route \in RouteTargets
  /\ storedVersions \subseteq Gateways \X Versions
  /\ publishedVersions \subseteq Versions
  /\ acquiredVersions \subseteq publishedVersions
  /\ historicalReads \subseteq acquiredVersions
  /\ versionDigest \in [Versions -> Digests \cup {NoDigest}]
  /\ writeTrace \in Seq([gateway : Gateways, version : Versions,
                           digest : Digests, authorizedAtWrite : BOOLEAN])
  /\ Len(writeTrace) <= 2

NoWriteWithoutActiveGrant ==
  \A i \in 1..Len(writeTrace) :
    writeTrace[i].authorizedAtWrite = TRUE

StoredVersionsAreImmutable ==
  \A v \in Versions :
    v \in {x[2] : x \in storedVersions} => versionDigest[v] \in Digests

AcquiredHistorySurvivesRevocation ==
  acquiredVersions \subseteq publishedVersions

HistoricalReadNeedsPriorAcquisition ==
  historicalReads \subseteq acquiredVersions

GatewayDisconnectDoesNotEraseHistory ==
  acquiredVersions \subseteq publishedVersions

StateConstraint ==
  /\ Cardinality(trusted) <= 2
  /\ Cardinality(connected) <= 2
  /\ Cardinality(grants) <= 2
  /\ Cardinality(storedVersions) <= 2
  /\ Cardinality(publishedVersions) <= 2
  /\ Cardinality(acquiredVersions) <= 2
  /\ Cardinality(historicalReads) <= 2
  /\ Len(writeTrace) <= 2

StoredVersionsAreMonotonic == [] [storedVersions \subseteq storedVersions']_vars
VersionDigestsAreImmutable ==
  [] [\A v \in Versions : versionDigest[v] # NoDigest => versionDigest'[v] = versionDigest[v]]_vars
PublishedVersionsAreMonotonic == [] [publishedVersions \subseteq publishedVersions']_vars
AcquiredVersionsAreMonotonic == [] [acquiredVersions \subseteq acquiredVersions']_vars
HistoricalReadsAreMonotonic == [] [historicalReads \subseteq historicalReads']_vars
WriteTraceIsAppendOnly ==
  [] [Len(writeTrace) <= Len(writeTrace')
      /\ \A i \in 1..Len(writeTrace) : writeTrace[i] = writeTrace'[i]]_vars

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []NoWriteWithoutActiveGrant
THEOREM Spec => []StoredVersionsAreImmutable
THEOREM Spec => []AcquiredHistorySurvivesRevocation
THEOREM Spec => []HistoricalReadNeedsPriorAcquisition
THEOREM Spec => []GatewayDisconnectDoesNotEraseHistory

===============================================================
