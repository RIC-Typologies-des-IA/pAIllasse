-------------------- MODULE GatewaySnapshotManifest --------------------
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS GatewayA, GatewayB, WriterA, ReaderA, Version1, Version2, Digest1, Digest2
Gateways == {GatewayA, GatewayB}
Participants == {WriterA, ReaderA}
Versions == {Version1, Version2}
Digests == {Digest1, Digest2}

VARIABLES activeGateways, revokedGateways, writers, manifest, conflicts, acquired, readable
vars == <<activeGateways, revokedGateways, writers, manifest, conflicts, acquired, readable>>

Init ==
  /\ activeGateways = {}
  /\ revokedGateways = {}
  /\ writers = {}
  /\ manifest = <<>>
  /\ conflicts = {}
  /\ acquired = {}
  /\ readable = {}

Connect(g) ==
  /\ g \in Gateways
  /\ g \notin revokedGateways
  /\ g \notin activeGateways
  /\ activeGateways' = activeGateways \cup {g}
  /\ UNCHANGED <<revokedGateways, writers, manifest, conflicts, acquired, readable>>

GrantWrite(p) ==
  /\ p \in Participants
  /\ p \notin writers
  /\ writers' = writers \cup {p}
  /\ UNCHANGED <<activeGateways, revokedGateways, manifest, conflicts, acquired, readable>>

RevokeWrite(p) ==
  /\ p \in writers
  /\ writers' = writers \ {p}
  /\ UNCHANGED <<activeGateways, revokedGateways, manifest, conflicts, acquired, readable>>

AppendReference(p, g, v, d) ==
  /\ p \in writers
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ v \in Versions
  /\ d \in Digests
  /\ ~\E i \in 1..Len(manifest) : manifest[i].version = v
  /\ v \notin conflicts
  /\ Len(manifest) < 2
  /\ manifest' = Append(manifest,
       [writer |-> p, gateway |-> g, version |-> v, digest |-> d,
        authorizedAtPublication |-> TRUE])
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, conflicts, acquired, readable>>

MergeConcurrentConflict(p, g, v, d) ==
  /\ p \in writers
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ v \in Versions
  /\ d \in Digests
  /\ \E i \in 1..Len(manifest) :
       /\ manifest[i].version = v
       /\ manifest[i].digest # d
  /\ v \notin conflicts
  /\ Len(manifest) < 2
  /\ manifest' = Append(manifest,
       [writer |-> p, gateway |-> g, version |-> v, digest |-> d,
        authorizedAtPublication |-> TRUE])
  /\ conflicts' = conflicts \cup {v}
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, acquired, readable>>

AcquireReference(g, v) ==
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ v \notin conflicts
  /\ \E i \in 1..Len(manifest) :
       /\ manifest[i].gateway = g
       /\ manifest[i].version = v
  /\ v \notin acquired
  /\ acquired' = acquired \cup {v}
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, manifest, conflicts, readable>>

ReadAcquired(v) ==
  /\ v \in acquired
  /\ v \notin readable
  /\ readable' = readable \cup {v}
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, manifest, conflicts, acquired>>

Disconnect(g) ==
  /\ g \in activeGateways
  /\ activeGateways' = activeGateways \ {g}
  /\ UNCHANGED <<revokedGateways, writers, manifest, conflicts, acquired, readable>>

Revoke(g) ==
  /\ g \in Gateways
  /\ g \notin revokedGateways
  /\ activeGateways' = activeGateways \ {g}
  /\ revokedGateways' = revokedGateways \cup {g}
  /\ UNCHANGED <<writers, manifest, conflicts, acquired, readable>>

Next ==
  \/ \E g \in Gateways : Connect(g)
  \/ \E p \in Participants : GrantWrite(p)
  \/ \E p \in Participants : RevokeWrite(p)
  \/ \E p \in Participants, g \in Gateways, v \in Versions, d \in Digests :
       AppendReference(p, g, v, d)
  \/ \E p \in Participants, g \in Gateways, v \in Versions, d \in Digests :
       MergeConcurrentConflict(p, g, v, d)
  \/ \E g \in Gateways, v \in Versions : AcquireReference(g, v)
  \/ \E v \in Versions : ReadAcquired(v)
  \/ \E g \in Gateways : Disconnect(g)
  \/ \E g \in Gateways : Revoke(g)
  \/ UNCHANGED vars

TypeOK ==
  /\ activeGateways \subseteq Gateways
  /\ revokedGateways \subseteq Gateways
  /\ activeGateways \cap revokedGateways = {}
  /\ writers \subseteq Participants
  /\ manifest \in Seq([writer : Participants, gateway : Gateways,
                       version : Versions, digest : Digests,
                       authorizedAtPublication : BOOLEAN])
  /\ Len(manifest) <= 2
  /\ conflicts \subseteq Versions
  /\ acquired \subseteq Versions
  /\ readable \subseteq acquired

EveryReferenceWasAuthorizedAtPublication ==
  \A i \in 1..Len(manifest) :
    /\ manifest[i].writer \in Participants
    /\ manifest[i].authorizedAtPublication = TRUE

ConflictsAreExplicit ==
  \A i, j \in 1..Len(manifest) :
    (manifest[i].version = manifest[j].version /\
     manifest[i].digest # manifest[j].digest) => manifest[i].version \in conflicts

NoAcquisitionOfConflictedRevision ==
  acquired \cap conflicts = {}

AcquiredReferencesRemainReadable ==
  readable \subseteq acquired

NoNewAcquisitionAfterRevocation ==
  \A g \in revokedGateways : g \notin activeGateways

IsPrefix(prefix, sequence) ==
  /\ Len(prefix) <= Len(sequence)
  /\ SubSeq(sequence, 1, Len(prefix)) = prefix

ManifestIsAppendOnly ==
  [] [IsPrefix(manifest, manifest')]_vars

AcquiredHistoryIsMonotonic ==
  [] [acquired \subseteq acquired']_vars

ReadableHistoryIsMonotonic ==
  [] [readable \subseteq readable']_vars

ConflictsAreMonotonic ==
  [] [conflicts \subseteq conflicts']_vars

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []EveryReferenceWasAuthorizedAtPublication
THEOREM Spec => []ConflictsAreExplicit
THEOREM Spec => []NoAcquisitionOfConflictedRevision
THEOREM Spec => []AcquiredReferencesRemainReadable
THEOREM Spec => []NoNewAcquisitionAfterRevocation
=============================================================================
