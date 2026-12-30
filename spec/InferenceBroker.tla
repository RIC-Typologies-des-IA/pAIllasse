---------------- MODULE InferenceBroker ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  OwnerA, OwnerB, PeerA, PeerB,
  EngineA, EngineB, NoEngine,
  ProviderA, ProviderB, ModelA, ModelB,
  PrimaryRun, BranchOne

Engines == {EngineA, EngineB}
Peers == {PeerA, PeerB}
Branches == {BranchOne}

OwnerOf(e) == IF e = EngineA THEN OwnerA ELSE OwnerB
PeerOf(e) == IF e = EngineA THEN PeerA ELSE PeerB
ProviderOf(e) == IF e = EngineA THEN ProviderA ELSE ProviderB
ModelOf(e) == IF e = EngineA THEN ModelA ELSE ModelB

VARIABLES enabled, consented, authorized, online, synchronized,
          failed, requestStatus, activePrimary, selectedEngine,
          completedBy, primaryHead, branchRuns, trace

vars == <<enabled, consented, authorized, online, synchronized,
          failed, requestStatus, activePrimary, selectedEngine,
          completedBy, primaryHead, branchRuns, trace>>

CanUse(e) ==
  e \in enabled
  /\ e \in consented
  /\ e \in authorized
  /\ e \notin failed
  /\ PeerOf(e) \in online
  /\ PeerOf(e) \in synchronized

Event(kind, e) ==
  [kind |-> kind,
   run |-> PrimaryRun,
   engine |-> e,
   owner |-> OwnerOf(e),
   peer |-> PeerOf(e),
   provider |-> ProviderOf(e),
   model |-> ModelOf(e)]

Init ==
  /\ enabled = Engines
  /\ consented = Engines
  /\ authorized = Engines
  /\ online = Peers
  /\ synchronized = Peers
  /\ failed = {}
  /\ requestStatus = "pending"
  /\ activePrimary = FALSE
  /\ selectedEngine = NoEngine
  /\ completedBy = NoEngine
  /\ primaryHead = 0
  /\ branchRuns = {}
  /\ trace = <<>>

StartPrimary ==
  /\ requestStatus = "pending"
  /\ ~activePrimary
  /\ (CanUse(EngineA) \/ CanUse(EngineB))
  /\ selectedEngine' =
       IF CanUse(EngineA) THEN EngineA ELSE EngineB
  /\ requestStatus' = "running"
  /\ activePrimary' = TRUE
  /\ trace' = Append(trace, Event("dispatched",
       IF CanUse(EngineA) THEN EngineA ELSE EngineB))
  /\ UNCHANGED <<enabled, consented, authorized, online,
                 synchronized, failed, completedBy, primaryHead,
                 branchRuns>>

CompletePrimary ==
  /\ requestStatus = "running"
  /\ activePrimary
  /\ selectedEngine \in Engines
  /\ requestStatus' = "completed"
  /\ activePrimary' = FALSE
  /\ completedBy' = selectedEngine
  /\ primaryHead' = primaryHead + 1
  /\ trace' = Append(trace, Event("completed", selectedEngine))
  /\ UNCHANGED <<enabled, consented, authorized, online,
                 synchronized, failed, selectedEngine, branchRuns>>

FailSelectedEngine ==
  /\ requestStatus = "running"
  /\ activePrimary
  /\ selectedEngine \in Engines
  /\ failed' = failed \cup {selectedEngine}
  /\ requestStatus' = "pending"
  /\ activePrimary' = FALSE
  /\ trace' = Append(trace, Event("failed", selectedEngine))
  /\ selectedEngine' = NoEngine
  /\ UNCHANGED <<enabled, consented, authorized, online,
                 synchronized, completedBy, primaryHead, branchRuns>>

DetachA ==
  /\ EngineA \in enabled
  /\ enabled' = enabled \ {EngineA}
  /\ UNCHANGED <<consented, authorized, online, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

AttachA ==
  /\ EngineA \notin enabled
  /\ enabled' = enabled \cup {EngineA}
  /\ failed' = failed \ {EngineA}
  /\ UNCHANGED <<consented, authorized, online, synchronized,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

RevokeA ==
  /\ EngineA \in authorized
  /\ authorized' = authorized \ {EngineA}
  /\ UNCHANGED <<enabled, consented, online, synchronized, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

DisconnectA ==
  /\ PeerA \in online
  /\ online' = online \ {PeerA}
  /\ synchronized' = synchronized \ {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

ReconnectA ==
  /\ PeerA \notin online
  /\ online' = online \cup {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

SynchronizeA ==
  /\ PeerA \in online
  /\ PeerA \notin synchronized
  /\ synchronized' = synchronized \cup {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, online, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

DesynchronizeA ==
  /\ PeerA \in synchronized
  /\ synchronized' = synchronized \ {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, online, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, trace>>

ForkParallelBranch ==
  /\ BranchOne \notin branchRuns
  /\ branchRuns' = branchRuns \cup {BranchOne}
  /\ UNCHANGED <<enabled, consented, authorized, online, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, trace>>

Next ==
  \/ StartPrimary
  \/ CompletePrimary
  \/ FailSelectedEngine
  \/ DetachA
  \/ AttachA
  \/ RevokeA
  \/ DisconnectA
  \/ ReconnectA
  \/ SynchronizeA
  \/ DesynchronizeA
  \/ ForkParallelBranch
  \/ UNCHANGED vars

TypeOK ==
  /\ enabled \subseteq Engines
  /\ consented \subseteq Engines
  /\ authorized \subseteq Engines
  /\ online \subseteq Peers
  /\ synchronized \subseteq online
  /\ failed \subseteq Engines
  /\ requestStatus \in {"pending", "running", "completed"}
  /\ activePrimary \in BOOLEAN
  /\ selectedEngine \in Engines \cup {NoEngine}
  /\ completedBy \in Engines \cup {NoEngine}
  /\ primaryHead \in Nat
  /\ branchRuns \subseteq Branches
  /\ trace \in Seq([kind : {"dispatched", "failed", "completed"},
                     run : {PrimaryRun},
                     engine : Engines,
                     owner : {OwnerA, OwnerB},
                     peer : Peers,
                     provider : {ProviderA, ProviderB},
                     model : {ModelA, ModelB}])

SingleFlightPrimary ==
  activePrimary => requestStatus = "running"

PendingDoesNotAdvance ==
  requestStatus = "pending" => ~activePrimary

NoEngineMeansWaiting ==
  (~CanUse(EngineA) /\ ~CanUse(EngineB) /\ requestStatus = "pending")
    => selectedEngine = NoEngine

CompletedRunHasActualEngineTrace ==
  requestStatus = "completed"
    => /\ completedBy \in Engines
       /\ Len(trace) > 0
       /\ trace[Len(trace)].kind = "completed"
       /\ trace[Len(trace)].engine = completedBy
       /\ trace[Len(trace)].provider = ProviderOf(completedBy)
       /\ trace[Len(trace)].model = ModelOf(completedBy)
       /\ trace[Len(trace)].owner = OwnerOf(completedBy)

BranchIsolatedFromPrimary ==
  branchRuns \subseteq Branches

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []SingleFlightPrimary
THEOREM Spec => []PendingDoesNotAdvance
THEOREM Spec => []NoEngineMeansWaiting
THEOREM Spec => []CompletedRunHasActualEngineTrace
THEOREM Spec => []BranchIsolatedFromPrimary

===============================================================
