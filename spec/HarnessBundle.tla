---------------- MODULE HarnessBundle ----------------
EXTENDS Naturals, FiniteSets

CONSTANTS
  Components, HasPrompt, HasEngine, EngineHasAlgorithm,
  Shareable, InitialExternalGrant, HarnessRoot, PromptV1, EngineV1,
  AlgorithmV1, NoComponent

ASSUME
  /\ Components \subseteq {HarnessRoot, NoComponent, PromptV1, EngineV1, AlgorithmV1}
  /\ HarnessRoot \in Components
  /\ NoComponent \notin Components
  /\ HasPrompt \in BOOLEAN
  /\ HasEngine \in BOOLEAN
  /\ EngineHasAlgorithm \in BOOLEAN
  /\ Shareable \subseteq Components
  /\ InitialExternalGrant \subseteq Components
  /\ Shareable \cap InitialExternalGrant = {}

Dependency(c, d) ==
  \/ (c = HarnessRoot /\ d = PromptV1 /\ HasPrompt)
  \/ (c = HarnessRoot /\ d = EngineV1 /\ HasEngine)
  \/ (c = EngineV1 /\ d = AlgorithmV1 /\ EngineHasAlgorithm)

Closed(s) ==
  \A c \in s :
    \A d \in Components :
      Dependency(c, d) => d \in s

HarnessClosure ==
  CHOOSE s \in SUBSET Components :
    /\ HarnessRoot \in s
    /\ Closed(s)
    /\ \A t \in SUBSET Components :
         (HarnessRoot \in t /\ Closed(t)) => s \subseteq t

VARIABLES releaseStatus, validationStatus, externalGrants, preparedIncluded,
          preparedExternal, manifestIncluded, manifestExternal,
          authorizedAtPublish

vars == <<releaseStatus, validationStatus, externalGrants, preparedIncluded,
          preparedExternal, manifestIncluded, manifestExternal,
          authorizedAtPublish>>

Init ==
  /\ releaseStatus = "none"
  /\ validationStatus = "notValidated"
  /\ externalGrants = InitialExternalGrant
  /\ preparedIncluded = {}
  /\ preparedExternal = {}
  /\ manifestIncluded = {}
  /\ manifestExternal = {}
  /\ authorizedAtPublish = {}

Prepare ==
  /\ releaseStatus = "none"
  /\ HarnessClosure \subseteq Shareable \cup externalGrants
  /\ preparedIncluded' = HarnessClosure \cap Shareable
  /\ preparedExternal' = HarnessClosure \ Shareable
  /\ validationStatus' = "notValidated"
  /\ releaseStatus' = "prepared"
  /\ UNCHANGED <<externalGrants, manifestIncluded,
                  manifestExternal, authorizedAtPublish>>

Validate ==
  /\ releaseStatus = "prepared"
  /\ preparedIncluded \cup preparedExternal = HarnessClosure
  /\ preparedIncluded \subseteq Shareable
  /\ preparedExternal \subseteq externalGrants
  /\ validationStatus' = "validated"
  /\ UNCHANGED <<releaseStatus, externalGrants, preparedIncluded,
                  preparedExternal, manifestIncluded, manifestExternal,
                  authorizedAtPublish>>

Commit ==
  /\ releaseStatus = "prepared"
  /\ validationStatus = "validated"
  /\ preparedIncluded \cup preparedExternal = HarnessClosure
  /\ preparedIncluded \subseteq Shareable
  /\ preparedExternal \subseteq externalGrants
  /\ manifestIncluded' = preparedIncluded
  /\ manifestExternal' = preparedExternal
  /\ authorizedAtPublish' = preparedExternal
  /\ releaseStatus' = "published"
  /\ UNCHANGED <<validationStatus, externalGrants, preparedIncluded, preparedExternal>>

AbortPrepared ==
  /\ releaseStatus = "prepared"
  /\ releaseStatus' = "none"
  /\ validationStatus' = "notValidated"
  /\ preparedIncluded' = {}
  /\ preparedExternal' = {}
  /\ UNCHANGED <<externalGrants, manifestIncluded,
                  manifestExternal, authorizedAtPublish>>

RevokeExternalGrant(c) ==
  /\ c \in externalGrants
  /\ externalGrants' = externalGrants \ {c}
  /\ IF releaseStatus = "published" /\ c \in manifestExternal
        THEN releaseStatus' = "blocked"
        ELSE UNCHANGED releaseStatus
  /\ IF releaseStatus = "prepared" /\ c \in preparedExternal
        THEN validationStatus' = "stale"
        ELSE UNCHANGED validationStatus
  /\ UNCHANGED <<preparedIncluded, preparedExternal,
                  manifestIncluded, manifestExternal, authorizedAtPublish>>

Next ==
  \/ Prepare
  \/ Validate
  \/ Commit
  \/ AbortPrepared
  \/ \E c \in Components : RevokeExternalGrant(c)
  \/ UNCHANGED vars

TypeOK ==
  /\ releaseStatus \in {"none", "prepared", "published", "blocked"}
  /\ validationStatus \in {"notValidated", "validated", "stale"}
  /\ externalGrants \subseteq Components
  /\ preparedIncluded \subseteq Components
  /\ preparedExternal \subseteq Components
  /\ manifestIncluded \subseteq Components
  /\ manifestExternal \subseteq Components
  /\ authorizedAtPublish \subseteq Components

PreparedClosureComplete ==
  releaseStatus = "prepared"
    => preparedIncluded \cup preparedExternal = HarnessClosure

PublishedClosureComplete ==
  releaseStatus \in {"published", "blocked"}
    => manifestIncluded \cup manifestExternal = HarnessClosure

NoPrivateComponentEmbedded ==
  /\ preparedIncluded \subseteq Shareable
  /\ manifestIncluded \subseteq Shareable

ExternalDependenciesAuthorizedAtPublication ==
  releaseStatus \in {"published", "blocked"}
    => manifestExternal \subseteq authorizedAtPublish

ValidationRecordedBeforePublication ==
  releaseStatus \in {"published", "blocked"} => validationStatus = "validated"

PublishedReleaseRunnable ==
  releaseStatus = "published"
    => manifestExternal \subseteq externalGrants

RevocationBlocksFutureUse ==
  releaseStatus = "blocked"
    => ~(manifestExternal \subseteq externalGrants)

NoSilentDependencySubstitution ==
  releaseStatus \in {"published", "blocked"}
    => manifestIncluded \cup manifestExternal = HarnessClosure

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []PreparedClosureComplete
THEOREM Spec => []PublishedClosureComplete
THEOREM Spec => []NoPrivateComponentEmbedded
THEOREM Spec => []ExternalDependenciesAuthorizedAtPublication
THEOREM Spec => []ValidationRecordedBeforePublication
THEOREM Spec => []PublishedReleaseRunnable
THEOREM Spec => []RevocationBlocksFutureUse
THEOREM Spec => []NoSilentDependencySubstitution

===============================================================
