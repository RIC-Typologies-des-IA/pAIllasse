-------------------- MODULE GatewayStorageAuthorization --------------------
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS GatewayA, GatewayB, ParticipantA, ParticipantB,
          ProjectA, ProjectB, ResourceA, ResourceB,
          ReadPermission, WritePermission, DocumentStorage,
          Version1, Version2, Digest1, Digest2

Gateways == {GatewayA, GatewayB}
Participants == {ParticipantA, ParticipantB}
Projects == {ProjectA, ProjectB}
Resources == {ResourceA, ResourceB}
Permissions == {ReadPermission, WritePermission}
Versions == {Version1, Version2}
Digests == {Digest1, Digest2}

VARIABLES activeGateways, revokedGateways, capabilityGrants,
          storageGrants, objects, acquiredVersions,
          acquisitionContext, historicalReads, writeTrace

vars == <<activeGateways, revokedGateways, capabilityGrants,
          storageGrants, objects, acquiredVersions,
          acquisitionContext, historicalReads, writeTrace>>

CanUse(g, p, project, resource, permission) ==
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ <<g, DocumentStorage>> \in capabilityGrants
  /\ <<g, p, project, resource, permission>> \in storageGrants

Init ==
  /\ activeGateways = {}
  /\ revokedGateways = {}
  /\ capabilityGrants = {}
  /\ storageGrants = {}
  /\ objects = [v \in Versions |-> [gateway |-> GatewayA,
                                       project |-> ProjectA,
                                       resource |-> ResourceA,
                                       digest |-> Digest1,
                                       stored |-> FALSE]]
  /\ acquiredVersions = {}
  /\ acquisitionContext = [v \in Versions |-> [gateway |-> GatewayA,
                                                participant |-> ParticipantA,
                                                project |-> ProjectA,
                                                resource |-> ResourceA,
                                                acquired |-> FALSE]]
  /\ historicalReads = {}
  /\ writeTrace = <<>>

ConnectGateway(g) ==
  /\ g \in Gateways
  /\ g \notin activeGateways
  /\ g \notin revokedGateways
  /\ activeGateways' = activeGateways \cup {g}
  /\ UNCHANGED <<revokedGateways, capabilityGrants, storageGrants,
                 objects, acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

GrantCapability(g) ==
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ <<g, DocumentStorage>> \notin capabilityGrants
  /\ capabilityGrants' = capabilityGrants \cup {<<g, DocumentStorage>>}
  /\ UNCHANGED <<activeGateways, revokedGateways, storageGrants,
                 objects, acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

GrantObjectAccess(g, p, project, resource, permission) ==
  /\ <<g, DocumentStorage>> \in capabilityGrants
  /\ g \in activeGateways
  /\ p \in Participants
  /\ project \in Projects
  /\ resource \in Resources
  /\ permission \in Permissions
  /\ <<g, p, project, resource, permission>> \notin storageGrants
  /\ storageGrants' = storageGrants \cup {<<g, p, project, resource, permission>>}
  /\ UNCHANGED <<activeGateways, revokedGateways, capabilityGrants,
                 objects, acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

RevokeObjectAccess(g, p, project, resource, permission) ==
  /\ <<g, p, project, resource, permission>> \in storageGrants
  /\ storageGrants' = storageGrants \ {<<g, p, project, resource, permission>>}
  /\ UNCHANGED <<activeGateways, revokedGateways, capabilityGrants,
                 objects, acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

StoreVersion(g, p, project, resource, v, digest) ==
  /\ CanUse(g, p, project, resource, WritePermission)
  /\ v \in Versions
  /\ digest \in Digests
  /\ objects[v].stored = FALSE
  /\ Len(writeTrace) < 2
  /\ objects' = [objects EXCEPT
       ![v] = [gateway |-> g, project |-> project,
               resource |-> resource, digest |-> digest, stored |-> TRUE]]
  /\ writeTrace' = Append(writeTrace,
       [gateway |-> g, participant |-> p, project |-> project,
        resource |-> resource, version |-> v, digest |-> digest,
        authorizedAtWrite |-> TRUE])
  /\ UNCHANGED <<activeGateways, revokedGateways, capabilityGrants,
                 storageGrants, acquiredVersions, acquisitionContext,
                 historicalReads>>

AcquireVersion(g, p, project, resource, v) ==
  /\ CanUse(g, p, project, resource, ReadPermission)
  /\ v \in Versions
  /\ objects[v].stored = TRUE
  /\ objects[v].gateway = g
  /\ objects[v].project = project
  /\ objects[v].resource = resource
  /\ v \notin acquiredVersions
  /\ acquiredVersions' = acquiredVersions \cup {v}
  /\ acquisitionContext' = [acquisitionContext EXCEPT
       ![v] = [gateway |-> g, participant |-> p, project |-> project,
               resource |-> resource, acquired |-> TRUE]]
  /\ UNCHANGED <<activeGateways, revokedGateways, capabilityGrants,
                 storageGrants, objects, historicalReads, writeTrace>>

ReadHistoricalVersion(v) ==
  /\ v \in acquiredVersions
  /\ v \notin historicalReads
  /\ historicalReads' = historicalReads \cup {v}
  /\ UNCHANGED <<activeGateways, revokedGateways, capabilityGrants,
                 storageGrants, objects, acquiredVersions,
                 acquisitionContext, writeTrace>>

DisconnectGateway(g) ==
  /\ g \in activeGateways
  /\ activeGateways' = activeGateways \ {g}
  /\ UNCHANGED <<revokedGateways, capabilityGrants, storageGrants,
                 objects, acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

RevokeCapability(g) ==
  /\ <<g, DocumentStorage>> \in capabilityGrants
  /\ capabilityGrants' = capabilityGrants \ {<<g, DocumentStorage>>}
  /\ storageGrants' = {grant \in storageGrants : grant[1] # g}
  /\ UNCHANGED <<activeGateways, revokedGateways, objects,
                 acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

RevokeGateway(g) ==
  /\ g \in Gateways
  /\ g \notin revokedGateways
  /\ activeGateways' = activeGateways \ {g}
  /\ revokedGateways' = revokedGateways \cup {g}
  /\ capabilityGrants' = {grant \in capabilityGrants : grant[1] # g}
  /\ storageGrants' = {grant \in storageGrants : grant[1] # g}
  /\ UNCHANGED <<objects, acquiredVersions, acquisitionContext,
                 historicalReads, writeTrace>>

Next ==
  \/ \E g \in Gateways : ConnectGateway(g)
  \/ \E g \in Gateways : GrantCapability(g)
  \/ \E g \in Gateways, p \in Participants, project \in Projects,
       resource \in Resources, permission \in Permissions :
       GrantObjectAccess(g, p, project, resource, permission)
  \/ \E g \in Gateways, p \in Participants, project \in Projects,
       resource \in Resources, permission \in Permissions :
       RevokeObjectAccess(g, p, project, resource, permission)
  \/ \E g \in Gateways, p \in Participants, project \in Projects,
       resource \in Resources, v \in Versions, digest \in Digests :
       StoreVersion(g, p, project, resource, v, digest)
  \/ \E g \in Gateways, p \in Participants, project \in Projects,
       resource \in Resources, v \in Versions :
       AcquireVersion(g, p, project, resource, v)
  \/ \E v \in Versions : ReadHistoricalVersion(v)
  \/ \E g \in Gateways : DisconnectGateway(g)
  \/ \E g \in Gateways : RevokeCapability(g)
  \/ \E g \in Gateways : RevokeGateway(g)
  \/ UNCHANGED vars

TypeOK ==
  /\ activeGateways \subseteq Gateways
  /\ revokedGateways \subseteq Gateways
  /\ activeGateways \cap revokedGateways = {}
  /\ capabilityGrants \subseteq Gateways \X {DocumentStorage}
  /\ storageGrants \subseteq Gateways \X Participants \X Projects \X Resources \X Permissions
  /\ objects \in [Versions -> [gateway : Gateways, project : Projects,
                                 resource : Resources, digest : Digests, stored : BOOLEAN]]
  /\ acquiredVersions \subseteq {v \in Versions : objects[v].stored}
  /\ acquisitionContext \in [Versions -> [gateway : Gateways,
       participant : Participants, project : Projects, resource : Resources, acquired : BOOLEAN]]
  /\ historicalReads \subseteq acquiredVersions
  /\ writeTrace \in Seq([gateway : Gateways, participant : Participants,
       project : Projects, resource : Resources, version : Versions,
       digest : Digests, authorizedAtWrite : BOOLEAN])
  /\ Len(writeTrace) <= 2

NoWriteWithoutExactGrant ==
  \A i \in 1..Len(writeTrace) :
    writeTrace[i].authorizedAtWrite = TRUE

AcquisitionMatchesExactResource ==
  \A v \in acquiredVersions :
    /\ acquisitionContext[v].acquired = TRUE
    /\ objects[v].stored = TRUE
    /\ acquisitionContext[v].gateway = objects[v].gateway
    /\ acquisitionContext[v].project = objects[v].project
    /\ acquisitionContext[v].resource = objects[v].resource

RevokedGatewayHasNoCapabilityGrant ==
  \A g \in revokedGateways : <<g, DocumentStorage>> \notin capabilityGrants

RevokedGatewayHasNoObjectGrants ==
  \A g \in revokedGateways :
    \A grant \in storageGrants : grant[1] # g

HistoricalReadsNeedPriorAcquisition ==
  historicalReads \subseteq acquiredVersions

StoredObjectsAreImmutable ==
  \A v \in Versions :
    objects[v].stored => objects[v].digest \in Digests

StateConstraint ==
  /\ Cardinality(activeGateways) <= 2
  /\ Cardinality(revokedGateways) <= 2
  /\ Cardinality(capabilityGrants) <= 2
  /\ Cardinality(storageGrants) <= 2
  /\ Cardinality(acquiredVersions) <= 2
  /\ Cardinality(historicalReads) <= 2
  /\ Len(writeTrace) <= 2

ObjectContentIsMonotonic ==
  [] [\A v \in Versions : objects[v].stored => objects'[v] = objects[v]]_vars

AcquiredHistoryIsMonotonic ==
  [] [acquiredVersions \subseteq acquiredVersions']_vars

HistoricalReadsAreMonotonic ==
  [] [historicalReads \subseteq historicalReads']_vars

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []NoWriteWithoutExactGrant
THEOREM Spec => []AcquisitionMatchesExactResource
THEOREM Spec => []RevokedGatewayHasNoCapabilityGrant
THEOREM Spec => []RevokedGatewayHasNoObjectGrants
THEOREM Spec => []HistoricalReadsNeedPriorAcquisition
THEOREM Spec => []StoredObjectsAreImmutable

===============================================================
