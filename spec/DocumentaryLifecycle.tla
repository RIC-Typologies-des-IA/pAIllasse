---------------- MODULE DocumentaryLifecycle ----------------
EXTENDS Naturals, FiniteSets

CONSTANTS Owner, Reader, Resource, V1, V2, V3, Bundle,
          AvailableVersions, RequiredBundleItems

ASSUME Owner # Reader
ASSUME {V1, V2, V3} \subseteq AvailableVersions
ASSUME RequiredBundleItems \subseteq AvailableVersions

VARIABLES committed, head, grantMode, grantRevoked, acquired,
          revokedAt, derivations, bundleState, bundleItems,
          visibleBundles

vars == <<committed, head, grantMode, grantRevoked, acquired,
          revokedAt, derivations, bundleState, bundleItems,
          visibleBundles>>

Init ==
  /\ committed = {V1}
  /\ head = V1
  /\ grantMode = "none"
  /\ grantRevoked = FALSE
  /\ acquired = {}
  /\ revokedAt = {}
  /\ derivations = {}
  /\ bundleState = "absent"
  /\ grantMode # "none"
  /\ ~grantRevoked
  /\ bundleItems = {}
  /\ visibleBundles = {}

IssueSnapshot ==
  /\ grantMode = "none"
  /\ grantRevoked = FALSE
  /\ grantMode' = "snapshot"
  /\ acquired' = acquired \cup {V1}
  /\ UNCHANGED <<committed, head, grantRevoked, revokedAt,
                 derivations, bundleState, bundleItems, visibleBundles>>

IssueStream ==
  /\ grantMode = "none"
  /\ grantRevoked = FALSE
  /\ grantMode' = "stream"
  /\ acquired' = acquired \cup {head}
  /\ UNCHANGED <<committed, head, grantRevoked, revokedAt,
                 derivations, bundleState, bundleItems, visibleBundles>>

CommitNextVersion(version) ==
  /\ version \in AvailableVersions \ committed
  /\ committed' = committed \cup {version}
  /\ head' = version
  /\ acquired' =
       IF grantMode = "stream" /\ ~grantRevoked
       THEN acquired \cup {version}
       ELSE acquired
  /\ UNCHANGED <<grantMode, grantRevoked, revokedAt,
                 derivations, bundleState, bundleItems, visibleBundles>>

RevokeGrant ==
  /\ grantMode # "none"
  /\ ~grantRevoked
  /\ grantRevoked' = TRUE
  /\ revokedAt' = committed
  /\ UNCHANGED <<committed, head, grantMode, acquired,
                 derivations, bundleState, bundleItems, visibleBundles>>

DeriveHistorical(version) ==
  /\ version \in acquired
  /\ <<Reader, version>> \notin derivations
  /\ derivations' = derivations \cup {<<Reader, version>>}
  /\ UNCHANGED <<committed, head, grantMode, grantRevoked, acquired,
                 revokedAt, bundleState, bundleItems, visibleBundles>>

PrepareBundle ==
  /\ bundleState = "absent"
  /\ grantMode # "none"
  /\ ~grantRevoked
  /\ RequiredBundleItems \subseteq committed
  /\ bundleState' = "prepared"
  /\ bundleItems' = RequiredBundleItems
  /\ UNCHANGED <<committed, head, grantMode, grantRevoked, acquired,
                 revokedAt, derivations, visibleBundles>>

CommitBundle ==
  /\ bundleState = "prepared"
  /\ grantMode # "none"
  /\ ~grantRevoked
  /\ bundleItems = RequiredBundleItems
  /\ bundleItems \subseteq committed
  /\ bundleState' = "committed"
  /\ visibleBundles' = visibleBundles \cup {Bundle}
  /\ UNCHANGED <<committed, head, grantMode, grantRevoked, acquired,
                 revokedAt, derivations, bundleItems>>

AbortBundle ==
  /\ bundleState = "prepared"
  /\ grantMode # "none"
  /\ ~grantRevoked
  /\ bundleState' = "aborted"
  /\ bundleItems' = {}
  /\ UNCHANGED <<committed, head, grantMode, grantRevoked, acquired,
                 revokedAt, derivations, visibleBundles>>

Next ==
  \/ IssueSnapshot
  \/ IssueStream
  \/ \E version \in AvailableVersions : CommitNextVersion(version)
  \/ RevokeGrant
  \/ \E version \in AvailableVersions : DeriveHistorical(version)
  \/ PrepareBundle
  \/ CommitBundle
  \/ AbortBundle
  \/ UNCHANGED vars

TypeOK ==
  /\ committed \subseteq AvailableVersions
  /\ head \in committed
  /\ grantMode \in {"none", "snapshot", "stream"}
  /\ grantRevoked \in BOOLEAN
  /\ acquired \subseteq committed
  /\ revokedAt \subseteq committed
  /\ derivations \subseteq {Reader} \X AvailableVersions
  /\ bundleState \in {"absent", "prepared", "committed", "aborted"}
  /\ bundleItems \subseteq AvailableVersions
  /\ visibleBundles \subseteq {Bundle}

NoAcquisitionAfterRevocation ==
  grantRevoked => acquired \subseteq revokedAt

HistoricalDerivationsRequireAcquisition ==
  \A derivation \in derivations : derivation[2] \in acquired

BundleVisibilityIsAtomic ==
  (Bundle \in visibleBundles) <=> (bundleState = "committed")

VisibleBundleContainsOnlyCommittedVersions ==
  Bundle \in visibleBundles => bundleItems \subseteq committed

SnapshotGrantDoesNotStream ==
  grantMode = "snapshot" => acquired = {V1}

RevocationPreservesHistoricalAcquisitions ==
  grantRevoked => acquired = revokedAt

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []NoAcquisitionAfterRevocation
THEOREM Spec => []HistoricalDerivationsRequireAcquisition
THEOREM Spec => []BundleVisibilityIsAtomic
THEOREM Spec => []VisibleBundleContainsOnlyCommittedVersions
THEOREM Spec => []SnapshotGrantDoesNotStream
THEOREM Spec => []RevocationPreservesHistoricalAcquisitions

===============================================================
