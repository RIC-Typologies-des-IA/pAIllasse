---------------- MODULE ExperimentLifecycle ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Runs, ConfigRevisions, DatasetRevisions, ProtocolRevisions, ProductContexts,
          ProtocolConfigurations, BatchTargets, DatasetItems, DatasetItemsByRevision

ASSUME
  /\ Runs # {}
  /\ ConfigRevisions # {}
  /\ DatasetRevisions # {}
  /\ ProtocolRevisions # {}
  /\ ProductContexts # {}
  /\ ProtocolConfigurations # {}
  /\ ProtocolConfigurations \subseteq ConfigRevisions
  /\ BatchTargets \subseteq Runs
  /\ Cardinality(BatchTargets) = Cardinality(ProtocolConfigurations)
  /\ DatasetItems # {}
  /\ DatasetItemsByRevision \in [DatasetRevisions -> SUBSET DatasetItems]

RunStates == {"absent", "planned", "running", "completed", "failed", "cancelled"}
Terminal == {"completed", "failed", "cancelled"}
ImmutableTerminal == {"completed", "cancelled"}

VARIABLES status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
          configProductContext, runProductContext, replayOf, runResults

vars == <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
          configProductContext, runProductContext, replayOf, runResults>>

Init ==
  /\ status = [r \in Runs |-> "absent"]
  /\ runConfig = [r \in Runs |-> CHOOSE c \in ConfigRevisions : TRUE]
  /\ runDataset = [r \in Runs |-> CHOOSE d \in DatasetRevisions : TRUE]
  /\ runProtocol = [r \in Runs |-> CHOOSE p \in ProtocolRevisions : TRUE]
  /\ protocolConfig = [p \in ProtocolRevisions |-> ProtocolConfigurations]
  /\ protocolDataset = [p \in ProtocolRevisions |-> CHOOSE d \in DatasetRevisions : TRUE]
  /\ configProductContext \in [ConfigRevisions -> ProductContexts]
  /\ runProductContext = [r \in Runs |-> configProductContext[runConfig[r]]]
  /\ replayOf = [r \in Runs |-> "none"]
  /\ runResults = [r \in Runs |-> {}]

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
  /\ runProductContext' = [runProductContext EXCEPT ![r] = configProductContext[c]]
  /\ replayOf' = [replayOf EXCEPT ![r] = "none"]
  /\ runResults' = [runResults EXCEPT ![r] = {}]
  /\ UNCHANGED <<protocolConfig, protocolDataset, configProductContext>>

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
  /\ runProductContext' = [runProductContext EXCEPT ![target] = runProductContext[source]]
  /\ replayOf' = [replayOf EXCEPT ![target] = source]
  /\ runResults' = [runResults EXCEPT ![target] = {}]
  /\ UNCHANGED <<protocolConfig, protocolDataset, configProductContext>>

Start(r) ==
  /\ r \in Runs
  /\ status[r] = "planned"
  /\ status' = [status EXCEPT ![r] = "running"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults>>

AppendResult(r, item) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ item \in DatasetItemsByRevision[runDataset[r]]
  /\ item \notin runResults[r]
  /\ runResults' = [runResults EXCEPT ![r] = @ \cup {item}]
  /\ UNCHANGED <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf>>

Complete(r) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ runResults[r] = DatasetItemsByRevision[runDataset[r]]
  /\ status' = [status EXCEPT ![r] = "completed"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults>>

Fail(r) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ status' = [status EXCEPT ![r] = "failed"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults>>

Resume(r) ==
  /\ r \in Runs
  /\ status[r] = "failed"
  /\ ~(\E target \in Runs : replayOf[target] = r)
  /\ status' = [status EXCEPT ![r] = "running"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults>>

Cancel(r) ==
  /\ r \in Runs
  /\ status[r] \in {"planned", "running"}
  /\ status' = [status EXCEPT ![r] = "cancelled"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults>>

PlanProtocolRuns(targets, p, configByRun) ==
  /\ targets = BatchTargets
  /\ Cardinality(targets) = Cardinality(protocolConfig[p])
  /\ configByRun \in [targets -> protocolConfig[p]]
  /\ {configByRun[r] : r \in targets} = protocolConfig[p]
  /\ \A r \in targets : status[r] = "absent"
  /\ status' = [r \in Runs |-> IF r \in targets THEN "planned" ELSE status[r]]
  /\ runConfig' = [r \in Runs |-> IF r \in targets THEN configByRun[r] ELSE runConfig[r]]
  /\ runDataset' = [r \in Runs |-> IF r \in targets THEN protocolDataset[p] ELSE runDataset[r]]
  /\ runProtocol' = [r \in Runs |-> IF r \in targets THEN p ELSE runProtocol[r]]
  /\ runProductContext' = [r \in Runs |-> IF r \in targets THEN configProductContext[configByRun[r]] ELSE runProductContext[r]]
  /\ replayOf' = [r \in Runs |-> IF r \in targets THEN "none" ELSE replayOf[r]]
  /\ runResults' = [r \in Runs |-> IF r \in targets THEN {} ELSE runResults[r]]
  /\ UNCHANGED <<protocolConfig, protocolDataset, configProductContext>>

PlanAny ==
  \/ \E r \in Runs, p \in ProtocolRevisions, c \in ConfigRevisions, d \in DatasetRevisions :
      PlanRun(r, p, c, d)
  \/ \E p \in ProtocolRevisions :
      \E configByRun \in [BatchTargets -> protocolConfig[p]] :
        PlanProtocolRuns(BatchTargets, p, configByRun)

ReplayAny ==
  \E source \in Runs, target \in Runs : ReplayRun(source, target)

CheckpointAny ==
  \E r \in Runs, item \in DatasetItems : AppendResult(r, item)

LifecycleNext ==
  \E r \in Runs : Start(r) \/ Complete(r) \/ Fail(r) \/ Resume(r) \/ Cancel(r)

NoTerminalRegression ==
  \A r \in Runs : status[r] \in ImmutableTerminal => status'[r] = status[r]

NoRunBindingMutation ==
  \A r \in Runs : status[r] # "absent" =>
    /\ runConfig'[r] = runConfig[r]
    /\ runDataset'[r] = runDataset[r]
    /\ runProtocol'[r] = runProtocol[r]
    /\ runProductContext'[r] = runProductContext[r]
    /\ replayOf'[r] = replayOf[r]

Next ==
  (PlanAny \/ ReplayAny \/ CheckpointAny \/ LifecycleNext)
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

RunProductContextMatchesConfiguration ==
  \A r \in Runs : status[r] = "absent" \/ runProductContext[r] = configProductContext[runConfig[r]]

RunStatusType ==
  \A r \in Runs : status[r] \in RunStates

RunResultsWithinDataset ==
  \A r \in Runs : runResults[r] \subseteq DatasetItemsByRevision[runDataset[r]]

CompletedRunHasAllResults ==
  \A r \in Runs : status[r] = "completed" => runResults[r] = DatasetItemsByRevision[runDataset[r]]

NoUnexpectedDeadlock ==
  (\E r \in Runs : status[r] \notin Terminal) => ENABLED Next

TerminalQuiescence ==
  (\A r \in Runs : status[r] \in Terminal)
  /\ (\A r \in Runs : status[r] = "failed" => \E target \in Runs : replayOf[target] = r)
  => ~ENABLED Next

ReplayIsWellFormed ==
  \A r \in Runs :
    replayOf[r] = "none"
    \/ (replayOf[r] \in Runs
        /\ replayOf[r] # r
        /\ status[replayOf[r]] \in Terminal
        /\ runProtocol[replayOf[r]] = runProtocol[r]
        /\ runConfig[replayOf[r]] = runConfig[r]
        /\ runDataset[replayOf[r]] = runDataset[r])

Spec == Init /\ [][Next]_vars

THEOREM Spec => []RunReferencesExist
THEOREM Spec => []RunResultsWithinDataset
THEOREM Spec => []CompletedRunHasAllResults

============================================================
