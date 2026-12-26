---------------- MODULE ExperimentLifecycle ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Runs, ConfigRevisions, DatasetRevisions, ProtocolRevisions

ASSUME Runs # {} /\ ConfigRevisions # {} /\ DatasetRevisions # {} /\ ProtocolRevisions # {}

RunStates == {"planned", "running", "completed", "failed", "cancelled"}
Terminal == {"completed", "failed", "cancelled"}

VARIABLES status, runConfig, runDataset, runProtocol, configPayload, datasetPayload, protocolConfig, protocolDataset, replayOf

vars == <<status, runConfig, runDataset, runProtocol, configPayload, datasetPayload, protocolConfig, protocolDataset, replayOf>>

Init ==
  /\ status = [r \in Runs |-> "planned"]
  /\ runConfig \in [Runs -> ConfigRevisions]
  /\ runDataset \in [Runs -> DatasetRevisions]
  /\ runProtocol \in [Runs -> ProtocolRevisions]
  /\ configPayload \in [ConfigRevisions -> Nat]
  /\ datasetPayload \in [DatasetRevisions -> Nat]
  /\ protocolConfig \in [ProtocolRevisions -> SUBSET ConfigRevisions]
  /\ protocolDataset \in [ProtocolRevisions -> DatasetRevisions]
  /\ \A r \in Runs : runConfig[r] \in protocolConfig[runProtocol[r]]
  /\ \A r \in Runs : runDataset[r] = protocolDataset[runProtocol[r]]
  /\ replayOf = [r \in Runs |-> {}]

Start(r) ==
  /\ r \in Runs
  /\ status[r] = "planned"
  /\ status' = [status EXCEPT ![r] = "running"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, configPayload, datasetPayload, protocolConfig, protocolDataset, replayOf>>

Complete(r) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ status' = [status EXCEPT ![r] = "completed"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, configPayload, datasetPayload, protocolConfig, protocolDataset, replayOf>>

Fail(r) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ status' = [status EXCEPT ![r] = "failed"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, configPayload, datasetPayload, protocolConfig, protocolDataset, replayOf>>

Cancel(r) ==
  /\ r \in Runs
  /\ status[r] \in {"planned", "running"}
  /\ status' = [status EXCEPT ![r] = "cancelled"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, configPayload, datasetPayload, protocolConfig, protocolDataset, replayOf>>

Next ==
  \E r \in Runs : Start(r) \/ Complete(r) \/ Fail(r) \/ Cancel(r)

RunReferencesExist ==
  /\ \A r \in Runs : runConfig[r] \in ConfigRevisions
  /\ \A r \in Runs : runDataset[r] \in DatasetRevisions
  /\ \A r \in Runs : runProtocol[r] \in ProtocolRevisions

RunConfigurationDeclared ==
  \A r \in Runs : runConfig[r] \in protocolConfig[runProtocol[r]]

RunDatasetMatchesProtocol ==
  \A r \in Runs : runDataset[r] = protocolDataset[runProtocol[r]]

RunStatusType ==
  \A r \in Runs : status[r] \in RunStates

RunSnapshotStable ==
  UNCHANGED <<runConfig, runDataset, runProtocol>>

NoTerminalRegression ==
  \A r \in Runs : status[r] \in Terminal => status'[r] = status[r]

Next ==
  (\E r \in Runs : Start(r) \/ Complete(r) \/ Fail(r) \/ Cancel(r))
  /\ RunSnapshotStable
  /\ NoTerminalRegression

Spec == Init /\ [][Next]_vars

THEOREM Spec => []RunReferencesExist

============================================================
