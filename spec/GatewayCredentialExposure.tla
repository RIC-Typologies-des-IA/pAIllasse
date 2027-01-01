---------------- MODULE GatewayCredentialExposure ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS ProviderSecret, NoRoute

RouteModes == {"gateway", "direct-no-secret", "direct-with-secret"}
RequestStates == {"idle", "running", "completed", "failed", "cancelled"}

VARIABLES routeMode, directConsent, browserSecrets, gatewaySecrets,
          gatewayUnlocked, gatewaySessionActive, providerSecretActive,
          requestStatus, requestMode, trace

vars == <<routeMode, directConsent, browserSecrets, gatewaySecrets,
          gatewayUnlocked, gatewaySessionActive, providerSecretActive,
          requestStatus, requestMode, trace>>

TraceEvent(kind, mode) ==
  [kind |-> kind, mode |-> mode,
   providerSecretInBrowser |-> (mode = "direct-with-secret")]

Init ==
  /\ routeMode = "gateway"
  /\ directConsent = FALSE
  /\ browserSecrets = {}
  /\ gatewaySecrets = {ProviderSecret}
  /\ gatewayUnlocked = FALSE
  /\ gatewaySessionActive = FALSE
  /\ providerSecretActive = TRUE
  /\ requestStatus = "idle"
  /\ requestMode = NoRoute
  /\ trace = <<>>

UnlockGateway ==
  /\ routeMode = "gateway"
  /\ ~gatewayUnlocked
  /\ gatewayUnlocked' = TRUE
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 gatewaySessionActive, providerSecretActive, requestStatus,
                 requestMode, trace>>

PairGatewaySession ==
  /\ routeMode = "gateway"
  /\ gatewayUnlocked
  /\ ~gatewaySessionActive
  /\ gatewaySessionActive' = TRUE
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 gatewayUnlocked, providerSecretActive, requestStatus,
                 requestMode, trace>>

LockGateway ==
  /\ gatewayUnlocked
  /\ gatewayUnlocked' = FALSE
  /\ gatewaySessionActive' = FALSE
  /\ requestStatus' = IF requestStatus = "running" /\ requestMode = "gateway"
       THEN "cancelled" ELSE requestStatus
  /\ trace' = IF requestStatus = "running" /\ requestMode = "gateway"
       THEN Append(trace, TraceEvent("cancelled", requestMode))
       ELSE trace
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 providerSecretActive, requestMode>>

RevokeGatewaySession ==
  /\ gatewaySessionActive
  /\ gatewaySessionActive' = FALSE
  /\ requestStatus' = IF requestStatus = "running" /\ requestMode = "gateway"
       THEN "cancelled" ELSE requestStatus
  /\ trace' = IF requestStatus = "running" /\ requestMode = "gateway"
       THEN Append(trace, TraceEvent("cancelled", requestMode))
       ELSE trace
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 gatewayUnlocked, providerSecretActive, requestMode>>

ConfigureDirectWithoutCredential ==
  /\ requestStatus # "running"
  /\ routeMode' = "direct-no-secret"
  /\ directConsent' = FALSE
  /\ browserSecrets' = {}
  /\ gatewaySessionActive' = FALSE
  /\ UNCHANGED <<gatewaySecrets, gatewayUnlocked, providerSecretActive,
                 requestStatus, requestMode, trace>>

ConfigureDirectWithCredentialAndConsent ==
  /\ requestStatus # "running"
  /\ providerSecretActive
  /\ routeMode' = "direct-with-secret"
  /\ directConsent' = TRUE
  /\ browserSecrets' = {ProviderSecret}
  /\ gatewaySessionActive' = FALSE
  /\ UNCHANGED <<gatewaySecrets, gatewayUnlocked, providerSecretActive,
                 requestStatus, requestMode, trace>>

ConfigureGatewayRoute ==
  /\ requestStatus # "running"
  /\ routeMode' = "gateway"
  /\ directConsent' = FALSE
  /\ browserSecrets' = {}
  /\ gatewaySessionActive' = FALSE
  /\ UNCHANGED <<gatewaySecrets, gatewayUnlocked, providerSecretActive,
                 requestStatus, requestMode, trace>>

RevokeDirectConsent ==
  /\ routeMode = "direct-with-secret"
  /\ directConsent
  /\ routeMode' = "direct-no-secret"
  /\ directConsent' = FALSE
  /\ browserSecrets' = {}
  /\ requestStatus' = IF requestStatus = "running" /\ requestMode = "direct-with-secret"
       THEN "cancelled" ELSE requestStatus
  /\ trace' = IF requestStatus = "running" /\ requestMode = "direct-with-secret"
       THEN Append(trace, TraceEvent("cancelled", requestMode))
       ELSE trace
  /\ UNCHANGED <<gatewaySecrets, gatewayUnlocked, gatewaySessionActive,
                 providerSecretActive, requestMode>>

RevokeProviderSecret ==
  /\ providerSecretActive
  /\ providerSecretActive' = FALSE
  /\ routeMode' = IF routeMode = "direct-with-secret" THEN "direct-no-secret" ELSE routeMode
  /\ directConsent' = FALSE
  /\ browserSecrets' = {}
  /\ gatewaySecrets' = {}
  /\ requestStatus' = IF requestStatus = "running" /\ requestMode # "direct-no-secret"
       THEN "cancelled" ELSE requestStatus
  /\ trace' = IF requestStatus = "running" /\ requestMode # "direct-no-secret"
       THEN Append(trace, TraceEvent("cancelled", requestMode))
       ELSE trace
  /\ UNCHANGED <<gatewayUnlocked, gatewaySessionActive, requestMode>>

ReprovisionProviderSecret ==
  /\ ~providerSecretActive
  /\ providerSecretActive' = TRUE
  /\ gatewaySecrets' = {ProviderSecret}
  /\ browserSecrets' = IF routeMode = "direct-with-secret" /\ directConsent
       THEN {ProviderSecret} ELSE {}
  /\ UNCHANGED <<routeMode, directConsent, gatewayUnlocked,
                 gatewaySessionActive, requestStatus, requestMode, trace>>

StartCall ==
  /\ requestStatus = "idle"
  /\ Len(trace) = 0
  /\ IF routeMode = "gateway"
       THEN gatewayUnlocked /\ gatewaySessionActive /\ providerSecretActive /\
            ProviderSecret \in gatewaySecrets
       ELSE IF routeMode = "direct-no-secret"
         THEN browserSecrets = {}
         ELSE directConsent /\ providerSecretActive /\
              ProviderSecret \in browserSecrets
  /\ requestStatus' = "running"
  /\ requestMode' = routeMode
  /\ trace' = Append(trace, TraceEvent("started", routeMode))
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 gatewayUnlocked, gatewaySessionActive, providerSecretActive>>

CompleteCall ==
  /\ requestStatus = "running"
  /\ requestStatus' = "completed"
  /\ trace' = Append(trace, TraceEvent("completed", requestMode))
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 gatewayUnlocked, gatewaySessionActive, providerSecretActive,
                 requestMode>>

FailCall ==
  /\ requestStatus = "running"
  /\ requestStatus' = "failed"
  /\ trace' = Append(trace, TraceEvent("failed", requestMode))
  /\ UNCHANGED <<routeMode, directConsent, browserSecrets, gatewaySecrets,
                 gatewayUnlocked, gatewaySessionActive, providerSecretActive,
                 requestMode>>

Next ==
  \/ UnlockGateway
  \/ PairGatewaySession
  \/ LockGateway
  \/ RevokeGatewaySession
  \/ ConfigureDirectWithoutCredential
  \/ ConfigureDirectWithCredentialAndConsent
  \/ ConfigureGatewayRoute
  \/ RevokeDirectConsent
  \/ RevokeProviderSecret
  \/ ReprovisionProviderSecret
  \/ StartCall
  \/ CompleteCall
  \/ FailCall
  \/ UNCHANGED vars

TypeOK ==
  /\ routeMode \in RouteModes
  /\ directConsent \in BOOLEAN
  /\ browserSecrets \subseteq {ProviderSecret}
  /\ gatewaySecrets \subseteq {ProviderSecret}
  /\ gatewayUnlocked \in BOOLEAN
  /\ gatewaySessionActive \in BOOLEAN
  /\ providerSecretActive \in BOOLEAN
  /\ requestStatus \in RequestStates
  /\ requestMode \in RouteModes \cup {NoRoute}
  /\ trace \in Seq([kind : {"started", "completed", "failed", "cancelled"},
                    mode : RouteModes,
                    providerSecretInBrowser : BOOLEAN])
  /\ Len(trace) <= 2

BrowserSecretExposureRequiresExplicitOptIn ==
  browserSecrets # {} =>
    routeMode = "direct-with-secret" /\ directConsent

GatewayRouteNeverExposesProviderSecret ==
  routeMode = "gateway" => browserSecrets = {}

DirectNoSecretRouteNeverExposesProviderSecret ==
  routeMode = "direct-no-secret" => browserSecrets = {}

CredentialedDirectRouteRequiresExplicitConsent ==
  routeMode = "direct-with-secret" =>
    directConsent /\ browserSecrets = {ProviderSecret}

GatewaySessionRequiresUnlockedVault ==
  gatewaySessionActive => gatewayUnlocked

GatewayCallRequiresVaultAndSession ==
  requestStatus = "running" /\ requestMode = "gateway" =>
    gatewayUnlocked /\ gatewaySessionActive /\ providerSecretActive /\
    ProviderSecret \in gatewaySecrets

CredentialedDirectCallRequiresConsent ==
  requestStatus = "running" /\ requestMode = "direct-with-secret" =>
    directConsent /\ providerSecretActive /\ ProviderSecret \in browserSecrets

RevokedCredentialBlocksCredentialedCalls ==
  ~providerSecretActive =>
    requestStatus # "running" \/ requestMode = "direct-no-secret"

TraceRecordsCredentialExposure ==
  \A i \in 1..Len(trace) :
    trace[i].providerSecretInBrowser = (trace[i].mode = "direct-with-secret")

RunningCallHasPinnedMode ==
  requestStatus = "running" =>
    requestMode = routeMode /\ Len(trace) > 0 /\
    trace[Len(trace)].kind = "started" /\
    trace[Len(trace)].mode = requestMode

AuditTraceMonotonic ==
  [] [Len(trace') >= Len(trace) /\
      \A i \in 1..Len(trace) : trace'[i] = trace[i]]_vars

StateConstraint ==
  Len(trace) <= 2

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []BrowserSecretExposureRequiresExplicitOptIn
THEOREM Spec => []GatewayRouteNeverExposesProviderSecret
THEOREM Spec => []DirectNoSecretRouteNeverExposesProviderSecret
THEOREM Spec => []CredentialedDirectRouteRequiresExplicitConsent
THEOREM Spec => []GatewaySessionRequiresUnlockedVault
THEOREM Spec => []GatewayCallRequiresVaultAndSession
THEOREM Spec => []CredentialedDirectCallRequiresConsent
THEOREM Spec => []RevokedCredentialBlocksCredentialedCalls
THEOREM Spec => []TraceRecordsCredentialExposure
THEOREM Spec => []RunningCallHasPinnedMode

=============================================================================
