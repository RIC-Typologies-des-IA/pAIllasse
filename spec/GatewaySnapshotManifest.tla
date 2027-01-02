-------------------- MODULE GatewaySnapshotManifest --------------------
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS GatewayA, GatewayB, WriterA, ReaderA, Version1, Version2, Digest1, Digest2
Gateways == {GatewayA, GatewayB}
Participants == {WriterA, ReaderA}
Versions == {Version1, Version2}
Digests == {Digest1, Digest2}

VARIABLES activeGateways, revokedGateways, writers, manifest, acquired, readable
vars == <<activeGateways, revokedGateways, writers, manifest, acquired, readable>>

Init ==
  /\ activeGateways = {}
  /\ revokedGateways = {}
  /\ manifest = <<>>
  /\ acquired = {}
  /\ readable = {}

Connect(g) ==
  /\ g \in Gateways
  /\ g \notin revokedGateways
  /\ g \notin activeGateways
  /\ activeGateways' = activeGateways \cup {g}
  /\ UNCHANGED <<revokedGateways, writers, manifest, acquired, readable>>

AppendReference(g, v, d) ==
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ v \in Versions
  /\ d \in Digests
  /\ ~\E i \in 1..Len(manifest) : manifest[i].version = v
  /\ Len(manifest) < 2
  /\ manifest' = Append(manifest, [gateway |-> g, version |-> v, digest |-> d])
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, acquired, readable>>

AcquireReference(g, v) ==
  /\ g \in activeGateways
  /\ g \notin revokedGateways
  /\ \E i \in 1..Len(manifest) :
       /\ manifest[i].gateway = g
       /\ manifest[i].version = v
  /\ v \notin acquired
  /\ acquired' = acquired \cup {v}
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, manifest, readable>>

ReadAcquired(v) ==
  /\ v \in acquired
  /\ v \notin readable
  /\ readable' = readable \cup {v}
  /\ UNCHANGED <<activeGateways, revokedGateways, writers, manifest, acquired>>

Disconnect(g) ==
  /\ g \in activeGateways
  /\ activeGateways' = activeGateways \ {g}
  /\ UNCHANGED <<revokedGateways, writers, manifest, acquired, readable>>

Revoke(g) ==
  /\ g \in Gateways
  /\ g \notin revokedGateways
  /\ activeGateways' = activeGateways \ {g}
  /\ revokedGateways' = revokedGateways \cup {g}
  /\ UNCHANGED <<writers, manifest, acquired, readable>>

Next ==
  \/ \E g \in Gateways : Connect(g)
  \/ \E g \in Gateways, v \in Versions, d \in Digests : AppendReference(g, v, d)
  \/ \E g \in Gateways, v \in Versions : AcquireReference(g, v)
  \/ \E v \in Versions : ReadAcquired(v)
  \/ \E g \in Gateways : Disconnect(g)
  \/ \E g \in Gateways : Revoke(g)
  \/ UNCHANGED vars

TypeOK ==
  /\ activeGateways \subseteq Gateways
  /\ revokedGateways \subseteq Gateways
  /\ activeGateways \cap revokedGateways = {}
  /\ manifest \in Seq([gateway : Gateways, version : Versions, digest : Digests])
  /\ Len(manifest) <= 2
  /\ acquired \subseteq Versions
  /\ readable \subseteq acquired

EveryReferenceWasAuthorizedAtPublication ==
  \\A i \\in 1..Len(manifest) : manifest[i].writer \\in Participants

OneImmutableReferencePerRevision ==
  \A i, j \in 1..Len(manifest) :
    manifest[i].version = manifest[j].version => i = j

AcquiredReferencesRemainReadable ==
  readable \subseteq acquired

RevocationPreservesManifest ==
  \A g \in revokedGateways :
    \A i \in 1..Len(manifest) : manifest[i].gateway = g => manifest[i].version \in Versions

NoNewAcquisitionAfterRevocation ==
  \A g \in revokedGateways : g \notin activeGateways

IsPrefix(prefix, sequence) ==
  /\\ Len(prefix) <= Len(sequence)
  /\\ SubSeq(sequence, 1, Len(prefix)) = prefix

ManifestIsAppendOnly ==
  [] [IsPrefix(manifest, manifest')]_vars

AcquiredHistoryIsMonotonic ==
  [] [acquired \subseteq acquired']_vars

ReadableHistoryIsMonotonic ==
  [] [readable \subseteq readable']_vars

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []EveryReferenceWasAuthorizedAtPublication
THEOREM Spec => []OneImmutableReferencePerRevision
THEOREM Spec => []AcquiredReferencesRemainReadable
THEOREM Spec => []NoNewAcquisitionAfterRevocation
=============================================================================
