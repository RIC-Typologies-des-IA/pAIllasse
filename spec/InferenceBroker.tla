---------------- MODULE InferenceBroker ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  OwnerA, OwnerB, PeerA, PeerB, MachineA, MachineB,
  EngineA, EngineB, EngineIdA, EngineIdB, NoEngine,
  ProviderA, ProviderB, ModelA, ModelB,
  HarnessV1, HarnessDigestV1, AlgorithmBundleV1,
  PrimaryRun, BranchOne

Engines == {EngineA, EngineB}
Peers == {PeerA, PeerB}
Machines == {MachineA, MachineB}
EngineIds == {EngineIdA, EngineIdB}
Branches == {BranchOne}

OwnerOf(e) == IF e = EngineA THEN OwnerA ELSE OwnerB
PeerOf(e) == IF e = EngineA THEN PeerA ELSE PeerB
MachineOf(e) == IF e = EngineA THEN MachineA ELSE MachineB
EngineIdOf(e) == IF e = EngineA THEN EngineIdA ELSE EngineIdB
ProviderOf(e) == IF e = EngineA THEN ProviderA ELSE ProviderB
ModelOf(e) == IF e = EngineA THEN ModelA ELSE ModelB

VARIABLES enabled, consented, authorized, online, synchronized,
          failed, requestStatus, activePrimary, selectedEngine,
          completedBy, primaryHead, branchRuns, branchStatus,
          branchEngine, branchHead, trace, branchTrace

vars == <<enabled, consented, authorized, online, synchronized,
          failed, requestStatus, activePrimary, selectedEngine,
          completedBy, primaryHead, branchRuns, branchStatus,
          branchEngine, branchHead, trace, branchTrace>>

CanUse(e) ==
  e \in enabled
  /\ e \in consented
  /\ e \in authorized
  /\ e \notin failed
  /\ PeerOf(e) \in online
  /\ PeerOf(e) \in synchronized

Event(runId, kind, e) ==
  [kind |-> kind,
   run |-> runId,
   engine |-> e,
   owner |-> OwnerOf(e),
   peer |-> PeerOf(e),
   machine |-> MachineOf(e),
   engineId |-> EngineIdOf(e),
   provider |-> ProviderOf(e),
   model |-> ModelOf(e),
   harnessVersion |-> HarnessV1,
   harnessDigest |-> HarnessDigestV1,
   algorithmBundle |-> AlgorithmBundleV1]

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
  /\ branchStatus = "absent"
  /\ branchEngine = NoEngine
  /\ branchHead = 0
  /\ trace = <<>>
  /\ branchTrace = <<>>

StartPrimary ==
  /\ requestStatus = "pending"
  /\ ~activePrimary
  /\ (CanUse(EngineA) \/ CanUse(EngineB))
  /\ selectedEngine' = IF CanUse(EngineA) THEN EngineA ELSE EngineB
  /\ requestStatus' = "running"
  /\ activePrimary' = TRUE
  /\ trace' = Append(trace,
       Event(PrimaryRun, "dispatched",
         IF CanUse(EngineA) THEN EngineA ELSE EngineB))
  /\ UNCHANGED <<enabled, consented, authorized, online,
                 synchronized, failed, completedBy, primaryHead,
                 branchRuns, branchStatus, branchEngine, branchHead,
                 branchTrace>>

CompletePrimary ==
  /\ requestStatus = "running"
  /\ activePrimary
  /\ selectedEngine \in Engines
  /\ requestStatus' = "completed"
  /\ activePrimary' = FALSE
  /\ completedBy' = selectedEngine
  /\ primaryHead' = primaryHead + 1
  /\ trace' = Append(trace, Event(PrimaryRun, "completed", selectedEngine))
  /\ UNCHANGED <<enabled, consented, authorized, online,
                 synchronized, failed, selectedEngine, branchRuns,
                 branchStatus, branchEngine, branchHead, branchTrace>>

FailSelectedEngine ==
  /\ requestStatus = "running"
  /\ activePrimary
  /\ selectedEngine \in Engines
  /\ failed' = failed \cup {selectedEngine}
  /\ requestStatus' = "pending"
  /\ activePrimary' = FALSE
  /\ trace' = Append(trace, Event(PrimaryRun, "failed", selectedEngine))
  /\ selectedEngine' = NoEngine
  /\ UNCHANGED <<enabled, consented, authorized, online,
                 synchronized, completedBy, primaryHead, branchRuns,
                 branchStatus, branchEngine, branchHead, branchTrace>>

DetachA ==
  /\ EngineA \in enabled
  /\ enabled' = enabled \ {EngineA}
  /\ UNCHANGED <<consented, authorized, online, synchronized, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

AttachA ==
  /\ EngineA \notin enabled
  /\ enabled' = enabled \cup {EngineA}
  /\ UNCHANGED <<consented, authorized, online, synchronized, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

RevokeA ==
  /\ EngineA \in authorized
  /\ authorized' = authorized \ {EngineA}
  /\ UNCHANGED <<enabled, consented, online, synchronized, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

DisconnectA ==
  /\ PeerA \in online
  /\ online' = online \ {PeerA}
  /\ synchronized' = synchronized \ {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

ReconnectA ==
  /\ PeerA \notin online
  /\ online' = online \cup {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

SynchronizeA ==
  /\ PeerA \in online
  /\ PeerA \notin synchronized
  /\ synchronized' = synchronized \cup {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, online, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

DesynchronizeA ==
  /\ PeerA \in synchronized
  /\ synchronized' = synchronized \ {PeerA}
  /\ UNCHANGED <<enabled, consented, authorized, online, failed,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchStatus,
                 branchEngine, branchHead, trace, branchTrace>>

ForkParallelBranch ==
  /\ branchStatus = "absent"
  /\ branchRuns' = branchRuns \cup {BranchOne}
  /\ branchStatus' = "pending"
  /\ UNCHANGED <<enabled, consented, authorized, online, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchEngine, branchHead,
                 trace, branchTrace>>

StartParallelBranch ==
  /\ branchStatus = "pending"
  /\ (CanUse(EngineA) \/ CanUse(EngineB))
  /\ branchEngine' = IF CanUse(EngineA) THEN EngineA ELSE EngineB
  /\ branchStatus' = "running"
  /\ branchTrace' = Append(branchTrace,
       Event(BranchOne, "dispatched",
         IF CanUse(EngineA) THEN EngineA ELSE EngineB))
  /\ UNCHANGED <<enabled, consented, authorized, online, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchHead, trace>>

CompleteParallelBranch ==
  /\ branchStatus = "running"
  /\ branchEngine \in Engines
  /\ branchStatus' = "completed"
  /\ branchHead' = branchHead + 1
  /\ branchTrace' = Append(branchTrace,
       Event(BranchOne, "completed", branchEngine))
  /\ UNCHANGED <<enabled, consented, authorized, online, synchronized,
                 failed, requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchEngine, trace>>

FailParallelBranch ==
  /\ branchStatus = "running"
  /\ branchEngine \in Engines
  /\ failed' = failed \cup {branchEngine}
  /\ branchStatus' = "pending"
  /\ branchEngine' = NoEngine
  /\ branchTrace' = Append(branchTrace,
       Event(BranchOne, "failed", branchEngine))
  /\ UNCHANGED <<enabled, consented, authorized, online, synchronized,
                 requestStatus, activePrimary, selectedEngine,
                 completedBy, primaryHead, branchRuns, branchHead, trace>>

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
  \/ StartParallelBranch
  \/ CompleteParallelBranch
  \/ FailParallelBranch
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
  /\ branchStatus \in {"absent", "pending", "running", "completed"}
  /\ branchEngine \in Engines \cup {NoEngine}
  /\ branchHead \in Nat
  /\ trace \in Seq([kind : {"dispatched", "failed", "completed"},
                     run : {PrimaryRun},
                     engine : Engines,
                     owner : {OwnerA, OwnerB},
                     peer : Peers,
                     machine : Machines,
                     engineId : EngineIds,
                     provider : {ProviderA, ProviderB},
                     model : {ModelA, ModelB},
                     harnessVersion : {HarnessV1},
                     harnessDigest : {HarnessDigestV1},
                     algorithmBundle : {AlgorithmBundleV1}])
  /\ branchTrace \in Seq([kind : {"dispatched", "failed", "completed"},
                           run : {BranchOne},
                           engine : Engines,
                           owner : {OwnerA, OwnerB},
                           peer : Peers,
                           machine : Machines,
                           engineId : EngineIds,
                           provider : {ProviderA, ProviderB},
                           model : {ModelA, ModelB},
                           harnessVersion : {HarnessV1},
                           harnessDigest : {HarnessDigestV1},
                           algorithmBundle : {AlgorithmBundleV1}])
  /\ Len(trace) <= 4
  /\ Len(branchTrace) <= 4

EngineIdentityIsMachineScoped ==
  /\ \A e \in Engines : MachineOf(e) \in Machines /\ EngineIdOf(e) \in EngineIds
  /\ \A e1 \in Engines, e2 \in Engines :
       EngineIdOf(e1) = EngineIdOf(e2) => MachineOf(e1) = MachineOf(e2)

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
       /\ trace[Len(trace)].machine = MachineOf(completedBy)
       /\ trace[Len(trace)].engineId = EngineIdOf(completedBy)
       /\ trace[Len(trace)].harnessVersion = HarnessV1
       /\ trace[Len(trace)].harnessDigest = HarnessDigestV1
       /\ trace[Len(trace)].algorithmBundle = AlgorithmBundleV1

BranchIsolatedFromPrimary ==
  /\ branchHead \in Nat
  /\ (branchHead > 0 => BranchOne \in branchRuns)
  /\ branchStatus = "absent" => branchHead = 0

CompletedBranchHasActualEngineTrace ==
  branchStatus = "completed"
    => /\ branchHead > 0
       /\ Len(branchTrace) > 0
       /\ branchTrace[Len(branchTrace)].kind = "completed"
       /\ branchTrace[Len(branchTrace)].engine \in Engines
       /\ branchTrace[Len(branchTrace)].machine = MachineOf(branchTrace[Len(branchTrace)].engine)
       /\ branchTrace[Len(branchTrace)].engineId = EngineIdOf(branchTrace[Len(branchTrace)].engine)
       /\ branchTrace[Len(branchTrace)].harnessVersion = HarnessV1
       /\ branchTrace[Len(branchTrace)].harnessDigest = HarnessDigestV1
       /\ branchTrace[Len(branchTrace)].algorithmBundle = AlgorithmBundleV1

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []EngineIdentityIsMachineScoped
THEOREM Spec => []SingleFlightPrimary
THEOREM Spec => []PendingDoesNotAdvance
THEOREM Spec => []NoEngineMeansWaiting
THEOREM Spec => []CompletedRunHasActualEngineTrace
THEOREM Spec => []BranchIsolatedFromPrimary
THEOREM Spec => []CompletedBranchHasActualEngineTrace

===============================================================
