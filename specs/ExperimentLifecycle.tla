---------------- MODULE ExperimentLifecycle ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Runs, ConfigRevisions, DatasetRevisions, ProtocolRevisions

ASSUME Runs # {} /\ ConfigRevisions # {} /\ DatasetRevisions # {} /\ ProtocolRevisions # {}

RunStates == {"absent", "planned", "running", "completed", "failed", "cancelled"}
Terminal == {"completed", "failed", "cancelled"}

VARIABLES status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset, replayOf

vars == <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset, replayOf>>

Init ==
  /\ status = [r \in Runs |-> "absent"]
  /\ runConfig = [r \in Runs |-> CHOOSE c \in ConfigRevisions : TRUE]
  /\ runDataset = [r \in Runs |-> CHOOSE d \in DatasetRevisions : TRUE]
  /\ runProtocol = [r \in Runs |-> CHOOSE p \in ProtocolRevisions : TRUE]
  /\ protocolConfig = [p \in ProtocolRevisions |-> ConfigRevisions]
  /\ protocolDataset = [p \in ProtocolRevisions |-> CHOOSE d \in DatasetRevisions : TRUE]
  /\ replayOf = [r \in Runs |-> {}]

PlanRun(r, p, c, d) ==
  /\ r \in Runs
  /\ status[r] = "absent"
  /\ p \in ProtocolRevisions
  /\ c \in protocolConfig[p]
  /\ d = protocolDataset[p]
  /\ status' = [status EXCEPT ![r] = "planned"]
  /\ runProtocol' = [runProtocol EXCEPT ![r] = p]
  /\ runConfig' = [runConfig EXCEPT ![r] = c]
  /\ runDataset' = [runDataset EXCEPT ![r] = d]
  /\ replayOf' = [replayOf EXCEPT ![r] = {}]
  /\ UNCHANGED <<protocolConfig, protocolDataset>>

ReplayRun(source, target) ==
  /\ source \in Runs
  /\ target \in Runs
  /\ source # target
  /\ status[source] \in Terminal
  /\ status[target] = "absent"
  /\ status' = [status EXCEPT ![target] = "planned"]
  /\ runProtocol' = [runProtocol EXCEPT ![target] = runProtocol[source]]
  /\ runConfig' = [runConfig EXCEPT ![target] = runConfig[source]]
  /\ runDataset' = [runDataset EXCEPT ![target] = runDataset[source]]
  /\ replayOf' = [replayOf EXCEPT ![target] = source]
  /\ UNCHANGED <<protocolConfig, protocolDataset>>

Start(r) ==
  /\ r \in Runs
  /\ status[r] = "planned"
  /\ status' = [status EXCEPT ![r] = "running"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset, replayOf>>

Complete(r) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ status' = [status EXCEPT ![r] = "completed"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset, replayOf>>

Fail(r) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ status' = [status EXCEPT ![r] = "failed"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset, replayOf>>

Cancel(r) ==
  /\ r \in Runs
  /\ status[r] \in {"planned", "running"}
  /\ status' = [status EXCEPT ![r] = "cancelled"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset, replayOf>>

PlanAny ==
  \E r \in Runs, p \in ProtocolRevisions, c \in ConfigRevisions, d \in DatasetRevisions :
    PlanRun(r, p, c, d)

ReplayAny ==
  \E source \in Runs, target \in Runs : ReplayRun(source, target)

LifecycleNext ==
  \E r \in Runs : Start(r) \/ Complete(r) \/ Fail(r) \/ Cancel(r)

NoTerminalRegression ==
  \A r \in Runs : status[r] \in Terminal => status'[r] = status[r]

NoRunBindingMutation ==
  \A r \in Runs : status[r] # "absent" =>
    /\ runConfig'[r] = runConfig[r]
    /\ runDataset'[r] = runDataset[r]
    /\ runProtocol'[r] = runProtocol[r]

Next ==
  (PlanAny \/ ReplayAny \/ LifecycleNext)
  /\ NoTerminalRegression
  /\ NoRunBindingMutation

RunReferencesExist ==
  \A r \in Runs :
    status[r] = "absent"
    \/ (runConfig[r] \in ConfigRevisions /\ runDataset[r] \in DatasetRevisions /\ runProtocol[r] \in ProtocolRevisions)

RunConfigurationDeclared ==
  \A r \in Runs : status[r] = "absent" \/ runConfig[r] \in protocolConfig[runProtocol[r]]

RunDatasetMatchesProtocol ==
  \A r \in Runs : status[r] = "absent" \/ runDataset[r] = protocolDataset[runProtocol[r]]

RunStatusType ==
  \A r \in Runs : status[r] \in RunStates

NoUnexpectedDeadlock ==
  (\E r \in Runs : status[r] \notin Terminal) => ENABLED Next

TerminalQuiescence ==
  (\A r \in Runs : status[r] \in Terminal) => ~ENABLED Next

ReplayIsWellFormed ==
  \A r \in Runs : replayOf[r] = {} \/ (replayOf[r] \in Runs /\ replayOf[r] # r)

Spec == Init /\ [][Next]_vars

THEOREM Spec => []RunReferencesExist

============================================================
