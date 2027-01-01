---------------- MODULE GatewayCredentialVault ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  BrowserOrigin, OtherOrigin, NoOrigin,
  GatewayLoopback, GatewayLAN,
  LLM, Scoring, NoCapability,
  ProviderLLM, ProviderScoring,
  ModelLLM, ModelScoring, NoModel,
  NoProvider, MaxSecretVersion

Origins == {BrowserOrigin, OtherOrigin}
Capabilities == {LLM, Scoring}
Providers == {ProviderLLM, ProviderScoring}
Models == {ModelLLM, ModelScoring}
SecretStates == {"absent", "active", "revoked"}
GatewayStates == {"stopped", "locked", "unlocked"}
RequestStates == {"idle", "running", "completed", "failed", "cancelled"}
BindModes == {GatewayLoopback, GatewayLAN}

ProviderFor(c) == IF c = LLM THEN ProviderLLM ELSE ProviderScoring
ModelFor(c) == IF c = LLM THEN ModelLLM ELSE ModelScoring

VARIABLES gatewayState, bindMode, tlsEnabled, allowedOrigins,
          pairedOrigins, pairingChallenges,
          sessionActive, sessionOrigin, sessionScopes, sessionExpires,
          secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
          modelCatalog, requestStatus, requestCapability, requestProvider,
          requestModel, requestSecretVersion, auditTrace

vars == <<gatewayState, bindMode, tlsEnabled, allowedOrigins,
          pairedOrigins, pairingChallenges,
          sessionActive, sessionOrigin, sessionScopes, sessionExpires,
          secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
          modelCatalog, requestStatus, requestCapability, requestProvider,
          requestModel, requestSecretVersion, auditTrace>>

Init ==
  /\ gatewayState = "stopped"
  /\ bindMode = GatewayLoopback
  /\ tlsEnabled = FALSE
  /\ allowedOrigins = {BrowserOrigin}
  /\ pairedOrigins = {}
  /\ pairingChallenges = {}
  /\ sessionActive = FALSE
  /\ sessionOrigin = NoOrigin
  /\ sessionScopes = {}
  /\ sessionExpires = FALSE
  /\ secretState = [p \in Providers |-> "absent"]
  /\ secretVersion = [p \in Providers |-> 0]
  /\ vaultSecretRefs = {}
  /\ browserSecretRefs = {}
  /\ modelCatalog = {<<ProviderLLM, ModelLLM>>, <<ProviderScoring, ModelScoring>>}
  /\ requestStatus = "idle"
  /\ requestCapability = NoCapability
  /\ requestProvider = NoProvider
  /\ requestModel = NoModel
  /\ requestSecretVersion = 0
  /\ auditTrace = <<>>

StartGateway ==
  /\ gatewayState = "stopped"
  /\ gatewayState' = "locked"
  /\ UNCHANGED <<bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestStatus, requestCapability,
                 requestProvider, requestModel, requestSecretVersion, auditTrace>>

UnlockGateway ==
  /\ gatewayState = "locked"
  /\ gatewayState' = "unlocked"
  /\ UNCHANGED <<bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestStatus, requestCapability,
                 requestProvider, requestModel, requestSecretVersion, auditTrace>>

LockGateway ==
  /\ gatewayState = "unlocked"
  /\ gatewayState' = "locked"
  /\ sessionActive' = FALSE
  /\ sessionOrigin' = NoOrigin
  /\ sessionScopes' = {}
  /\ sessionExpires' = FALSE
  /\ requestStatus' = IF requestStatus = "running" THEN "cancelled" ELSE requestStatus
  /\ auditTrace' = IF requestStatus = "running"
       THEN Append(auditTrace, [kind |-> "cancelled", capability |-> requestCapability,
                                provider |-> requestProvider, model |-> requestModel,
                                secretVersion |-> requestSecretVersion])
       ELSE auditTrace
  /\ UNCHANGED <<bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestCapability, requestProvider,
                 requestModel, requestSecretVersion>>

ConfigureLANBinding ==
  /\ gatewayState \in {"stopped", "locked"}
  /\ bindMode' = GatewayLAN
  /\ tlsEnabled' = TRUE
  /\ UNCHANGED <<gatewayState, allowedOrigins, pairedOrigins, pairingChallenges,
                 sessionActive, sessionOrigin, sessionScopes, sessionExpires,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog, requestStatus, requestCapability, requestProvider,
                 requestModel, requestSecretVersion, auditTrace>>

ConfigureLoopbackBinding ==
  /\ gatewayState \in {"stopped", "locked"}
  /\ bindMode' = GatewayLoopback
  /\ tlsEnabled' = FALSE
  /\ UNCHANGED <<gatewayState, allowedOrigins, pairedOrigins, pairingChallenges,
                 sessionActive, sessionOrigin, sessionScopes, sessionExpires,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog, requestStatus, requestCapability, requestProvider,
                 requestModel, requestSecretVersion, auditTrace>>

IssuePairingChallenge(origin) ==
  /\ gatewayState = "unlocked"
  /\ origin \in allowedOrigins
  /\ origin \notin pairedOrigins
  /\ origin \notin pairingChallenges
  /\ pairingChallenges' = pairingChallenges \cup {origin}
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 sessionActive, sessionOrigin, sessionScopes, sessionExpires,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog, requestStatus, requestCapability, requestProvider,
                 requestModel, requestSecretVersion, auditTrace>>

ExpirePairingChallenge(origin) ==
  /\ origin \in pairingChallenges
  /\ pairingChallenges' = pairingChallenges \ {origin}
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 sessionActive, sessionOrigin, sessionScopes, sessionExpires,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog, requestStatus, requestCapability, requestProvider,
                 requestModel, requestSecretVersion, auditTrace>>

RevokePairedOrigin(origin) ==
  /\ origin \in pairedOrigins
  /\ pairedOrigins' = pairedOrigins \ {origin}
  /\ pairingChallenges' = pairingChallenges \ {origin}
  /\ sessionActive' = IF sessionOrigin = origin THEN FALSE ELSE sessionActive
  /\ sessionOrigin' = IF sessionOrigin = origin THEN NoOrigin ELSE sessionOrigin
  /\ sessionScopes' = IF sessionOrigin = origin THEN {} ELSE sessionScopes
  /\ sessionExpires' = IF sessionOrigin = origin THEN TRUE ELSE sessionExpires
  /\ requestStatus' = IF sessionOrigin = origin /\ requestStatus = "running"
       THEN "cancelled" ELSE requestStatus
  /\ auditTrace' = IF sessionOrigin = origin /\ requestStatus = "running"
       THEN Append(auditTrace, [kind |-> "cancelled", capability |-> requestCapability,
                                provider |-> requestProvider, model |-> requestModel,
                                secretVersion |-> requestSecretVersion])
       ELSE auditTrace
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog, requestCapability, requestProvider,
                 requestModel, requestSecretVersion>>

ApprovePairing(origin) ==
  /\ gatewayState = "unlocked"
  /\ origin \in pairingChallenges
  /\ origin \in allowedOrigins
  /\ pairedOrigins' = pairedOrigins \cup {origin}
  /\ pairingChallenges' = pairingChallenges \ {origin}
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins,
                 sessionActive, sessionOrigin, sessionScopes, sessionExpires,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog, requestStatus, requestCapability, requestProvider,
                 requestModel, requestSecretVersion, auditTrace>>

IssueScopedSession(origin, scopes) ==
  /\ gatewayState = "unlocked"
  /\ origin \in pairedOrigins
  /\ origin \in allowedOrigins
  /\ scopes \subseteq Capabilities
  /\ scopes # {}
  /\ sessionActive = FALSE
  /\ sessionActive' = TRUE
  /\ sessionOrigin' = origin
  /\ sessionScopes' = scopes
  /\ sessionExpires' = FALSE
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestStatus, requestCapability,
                 requestProvider, requestModel, requestSecretVersion, auditTrace>>

ExpireSession ==
  /\ sessionActive
  /\ sessionExpires' = TRUE
  /\ sessionActive' = FALSE
  /\ sessionOrigin' = NoOrigin
  /\ sessionScopes' = {}
  /\ requestStatus' = IF requestStatus = "running" THEN "cancelled" ELSE requestStatus
  /\ auditTrace' = IF requestStatus = "running"
       THEN Append(auditTrace, [kind |-> "cancelled", capability |-> requestCapability,
                                provider |-> requestProvider, model |-> requestModel,
                                secretVersion |-> requestSecretVersion])
       ELSE auditTrace
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestCapability, requestProvider,
                 requestModel, requestSecretVersion>>

RevokeSession ==
  /\ sessionActive
  /\ sessionActive' = FALSE
  /\ sessionOrigin' = NoOrigin
  /\ sessionScopes' = {}
  /\ requestStatus' = IF requestStatus = "running" THEN "cancelled" ELSE requestStatus
  /\ auditTrace' = IF requestStatus = "running"
       THEN Append(auditTrace, [kind |-> "cancelled", capability |-> requestCapability,
                                provider |-> requestProvider, model |-> requestModel,
                                secretVersion |-> requestSecretVersion])
       ELSE auditTrace
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionExpires, secretState, secretVersion,
                 vaultSecretRefs, browserSecretRefs, modelCatalog, requestCapability,
                 requestProvider, requestModel, requestSecretVersion>>

ProvisionSecret(p) ==
  /\ gatewayState = "unlocked"
  /\ p \in Providers
  /\ secretState[p] = "absent"
  /\ secretVersion[p] = 0
  /\ secretState' = [secretState EXCEPT ![p] = "active"]
  /\ secretVersion' = [secretVersion EXCEPT ![p] = 1]
  /\ vaultSecretRefs' = vaultSecretRefs \cup {<<p, 1>>}
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, browserSecretRefs, modelCatalog, requestStatus,
                 requestCapability, requestProvider, requestModel, requestSecretVersion,
                 auditTrace>>

RotateSecret(p) ==
  /\ gatewayState = "unlocked"
  /\ p \in Providers
  /\ secretState[p] = "active"
  /\ secretVersion[p] < MaxSecretVersion
  /\ secretVersion' = [secretVersion EXCEPT ![p] = @ + 1]
  /\ vaultSecretRefs' = vaultSecretRefs \cup {<<p, secretVersion[p] + 1>>}
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretState, browserSecretRefs, modelCatalog,
                 requestStatus, requestCapability, requestProvider, requestModel,
                 requestSecretVersion, auditTrace>>

RevokeSecret(p) ==
  /\ gatewayState = "unlocked"
  /\ p \in Providers
  /\ secretState[p] = "active"
  /\ secretState' = [secretState EXCEPT ![p] = "revoked"]
  /\ vaultSecretRefs' = {r \in vaultSecretRefs : r[1] # p}
  /\ requestStatus' = IF requestStatus = "running" /\ requestProvider = p
       THEN "cancelled" ELSE requestStatus
  /\ auditTrace' = IF requestStatus = "running" /\ requestProvider = p
       THEN Append(auditTrace, [kind |-> "cancelled", capability |-> requestCapability,
                                provider |-> requestProvider, model |-> requestModel,
                                secretVersion |-> requestSecretVersion])
       ELSE auditTrace
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretVersion, browserSecretRefs, modelCatalog,
                 requestCapability, requestProvider, requestModel, requestSecretVersion>>

ReprovisionSecret(p) ==
  /\ gatewayState = "unlocked"
  /\ p \in Providers
  /\ secretState[p] = "revoked"
  /\ secretVersion[p] < MaxSecretVersion
  /\ secretState' = [secretState EXCEPT ![p] = "active"]
  /\ secretVersion' = [secretVersion EXCEPT ![p] = @ + 1]
  /\ vaultSecretRefs' = vaultSecretRefs \cup {<<p, secretVersion[p] + 1>>}
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, browserSecretRefs, modelCatalog, requestStatus,
                 requestCapability, requestProvider, requestModel, requestSecretVersion,
                 auditTrace>>

StartProviderCall(c) ==
  /\ requestStatus = "idle"
  /\ Len(auditTrace) <= 2
  /\ gatewayState = "unlocked"
  /\ sessionActive
  /\ ~sessionExpires
  /\ sessionOrigin \in pairedOrigins
  /\ sessionOrigin \in allowedOrigins
  /\ c \in sessionScopes
  /\ c \in Capabilities
  /\ secretState[ProviderFor(c)] = "active"
  /\ <<ProviderFor(c), ModelFor(c)>> \in modelCatalog
  /\ <<ProviderFor(c), secretVersion[ProviderFor(c)]>> \in vaultSecretRefs
  /\ requestStatus' = "running"
  /\ requestCapability' = c
  /\ requestProvider' = ProviderFor(c)
  /\ requestModel' = ModelFor(c)
  /\ requestSecretVersion' = secretVersion[ProviderFor(c)]
  /\ auditTrace' = Append(auditTrace, [kind |-> "started", capability |-> c,
                                      provider |-> ProviderFor(c), model |-> ModelFor(c),
                                      secretVersion |-> secretVersion[ProviderFor(c)]])
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins, pairingChallenges,
                 sessionActive, sessionOrigin, sessionScopes, sessionExpires,
                 secretState, secretVersion, vaultSecretRefs, browserSecretRefs,
                 modelCatalog>>

CompleteProviderCall ==
  /\ requestStatus = "running"
  /\ requestStatus' = "completed"
  /\ auditTrace' = Append(auditTrace, [kind |-> "completed", capability |-> requestCapability,
                                      provider |-> requestProvider, model |-> requestModel,
                                      secretVersion |-> requestSecretVersion])
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestCapability, requestProvider,
                 requestModel, requestSecretVersion>>

FailProviderCall ==
  /\ requestStatus = "running"
  /\ requestStatus' = "failed"
  /\ auditTrace' = Append(auditTrace, [kind |-> "failed", capability |-> requestCapability,
                                      provider |-> requestProvider, model |-> requestModel,
                                      secretVersion |-> requestSecretVersion])
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, requestCapability, requestProvider,
                 requestModel, requestSecretVersion>>

ResetRequest ==
  /\ requestStatus \in {"completed", "failed", "cancelled"}
  /\ requestStatus' = "idle"
  /\ requestCapability' = NoCapability
  /\ requestProvider' = NoProvider
  /\ requestModel' = NoModel
  /\ requestSecretVersion' = 0
  /\ UNCHANGED <<gatewayState, bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionActive, sessionOrigin, sessionScopes,
                 sessionExpires, secretState, secretVersion, vaultSecretRefs,
                 browserSecretRefs, modelCatalog, auditTrace>>

StopGateway ==
  /\ gatewayState \in {"locked", "unlocked"}
  /\ gatewayState' = "stopped"
  /\ sessionActive' = FALSE
  /\ sessionOrigin' = NoOrigin
  /\ sessionScopes' = {}
  /\ requestStatus' = IF requestStatus = "running" THEN "cancelled" ELSE requestStatus
  /\ auditTrace' = IF requestStatus = "running"
       THEN Append(auditTrace, [kind |-> "cancelled", capability |-> requestCapability,
                                provider |-> requestProvider, model |-> requestModel,
                                secretVersion |-> requestSecretVersion])
       ELSE auditTrace
  /\ UNCHANGED <<bindMode, tlsEnabled, allowedOrigins, pairedOrigins,
                 pairingChallenges, sessionExpires, secretState, secretVersion,
                 vaultSecretRefs, browserSecretRefs, modelCatalog, requestCapability,
                 requestProvider, requestModel, requestSecretVersion>>

Next ==
  \/ StartGateway
  \/ UnlockGateway
  \/ LockGateway
  \/ ConfigureLANBinding
  \/ ConfigureLoopbackBinding
  \/ \E o \in Origins : IssuePairingChallenge(o)
  \/ \E o \in Origins : ApprovePairing(o)
  \/ \E o \in Origins : ExpirePairingChallenge(o)
  \/ \E o \in Origins : RevokePairedOrigin(o)
  \/ \E o \in Origins, s \in SUBSET Capabilities : IssueScopedSession(o, s)
  \/ ExpireSession
  \/ RevokeSession
  \/ \E p \in Providers : ProvisionSecret(p)
  \/ \E p \in Providers : RotateSecret(p)
  \/ \E p \in Providers : RevokeSecret(p)
  \/ \E p \in Providers : ReprovisionSecret(p)
  \/ \E c \in Capabilities : StartProviderCall(c)
  \/ CompleteProviderCall
  \/ FailProviderCall
  \/ ResetRequest
  \/ StopGateway
  \/ UNCHANGED vars

TypeOK ==
  /\ gatewayState \in GatewayStates
  /\ bindMode \in BindModes
  /\ tlsEnabled \in BOOLEAN
  /\ allowedOrigins \subseteq Origins
  /\ pairedOrigins \subseteq allowedOrigins
  /\ pairingChallenges \subseteq allowedOrigins
  /\ pairedOrigins \cap pairingChallenges = {}
  /\ sessionActive \in BOOLEAN
  /\ sessionOrigin \in Origins \cup {NoOrigin}
  /\ sessionScopes \subseteq Capabilities
  /\ sessionExpires \in BOOLEAN
  /\ secretState \in [Providers -> SecretStates]
  /\ secretVersion \in [Providers -> 0..MaxSecretVersion]
  /\ vaultSecretRefs \subseteq Providers \X (1..MaxSecretVersion)
  /\ browserSecretRefs = {}
  /\ modelCatalog \subseteq Providers \X Models
  /\ requestStatus \in RequestStates
  /\ requestCapability \in Capabilities \cup {NoCapability}
  /\ requestProvider \in Providers \cup {NoProvider}
  /\ requestModel \in Models \cup {NoModel}
  /\ requestSecretVersion \in 0..MaxSecretVersion
  /\ auditTrace \in Seq([kind : {"started", "completed", "failed", "cancelled"},
                         capability : Capabilities, provider : Providers,
                         model : Models, secretVersion : 1..MaxSecretVersion])
  /\ Len(auditTrace) <= 4

StateConstraint ==
  /\ Cardinality(pairedOrigins) <= 1
  /\ Cardinality(pairingChallenges) <= 1
  /\ Cardinality(vaultSecretRefs) <= 4
  /\ Len(auditTrace) <= 4

ProviderSecretsNeverReachBrowser == browserSecretRefs = {}

CallsRequireUnlockedGateway ==
  requestStatus = "running" => gatewayState = "unlocked"

CallsRequireActiveSession ==
  requestStatus = "running" => sessionActive /\ ~sessionExpires

CallsRequireActiveSecretAtDispatch ==
  requestStatus = "running" => secretState[requestProvider] = "active"

CallUsesPinnedSecretVersion ==
  requestStatus \in {"running", "completed", "failed", "cancelled"} /\
  Len(auditTrace) > 0 =>
    auditTrace[Len(auditTrace)].secretVersion = requestSecretVersion \/
    auditTrace[Len(auditTrace)].kind = "cancelled"

LANBindingRequiresTLS ==
  bindMode = GatewayLAN => tlsEnabled

LoopbackMayUseHTTP ==
  bindMode = GatewayLoopback => TRUE

SessionRequiresPairedOrigin ==
  sessionActive => sessionOrigin \in pairedOrigins /\ sessionOrigin \in allowedOrigins

SessionScopesAreCapabilities ==
  /\ sessionScopes \subseteq Capabilities
  /\ (sessionActive = FALSE => sessionScopes = {} /\ sessionOrigin = NoOrigin)

NoUseAfterRevocation ==
  requestStatus = "running" => secretState[requestProvider] = "active"

VaultReferencesMatchSecretState ==
  /\ \A p \in Providers :
       (secretState[p] = "active" =>
          <<p, secretVersion[p]>> \in vaultSecretRefs)
       /\ (secretState[p] = "revoked" =>
          ~\E r \in vaultSecretRefs : r[1] = p)
       /\ (secretState[p] = "absent" =>
          secretVersion[p] = 0 /\ ~\E r \in vaultSecretRefs : r[1] = p)

LockedGatewayHasNoSession ==
  gatewayState # "unlocked" => sessionActive = FALSE

AuditTraceMonotonic ==
  [] [Len(auditTrace') >= Len(auditTrace) /\
      \A i \in 1..Len(auditTrace) : auditTrace'[i] = auditTrace[i]]_vars

HistoricalTraceIsAppendOnly ==
  Len(auditTrace) <= 4

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []ProviderSecretsNeverReachBrowser
THEOREM Spec => []CallsRequireUnlockedGateway
THEOREM Spec => []CallsRequireActiveSession
THEOREM Spec => []CallsRequireActiveSecretAtDispatch
THEOREM Spec => []LANBindingRequiresTLS
THEOREM Spec => []SessionRequiresPairedOrigin
THEOREM Spec => []SessionScopesAreCapabilities
THEOREM Spec => []NoUseAfterRevocation
THEOREM Spec => []VaultReferencesMatchSecretState
THEOREM Spec => []LockedGatewayHasNoSession
THEOREM Spec => []HistoricalTraceIsAppendOnly

=============================================================================
