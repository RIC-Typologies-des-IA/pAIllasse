---------------- MODULE ExperimentLifecycle ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Runs, ConfigRevisions, DatasetRevisions, ProtocolRevisions, ProductContexts,
          ProtocolConfigurations, BatchTargets, DatasetItems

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

DatasetItemsByRevision == [d \in DatasetRevisions |-> DatasetItems]

RunStates == {"absent", "planned", "running", "completed", "failed", "cancelled"}
Terminal == {"completed", "failed", "cancelled"}
ImmutableTerminal == {"completed", "cancelled"}

VARIABLES status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
          configProductContext, runProductContext, replayOf, runResults, executionId,
          inFlightItem, indeterminateItems

vars == <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
          configProductContext, runProductContext, replayOf, runResults, executionId,
          inFlightItem, indeterminateItems>>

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
  /\ executionId = [r \in Runs |-> "none"]
  /\ inFlightItem = [r \in Runs |-> "none"]
  /\ indeterminateItems = [r \in Runs |-> {}]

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
  /\ executionId' = [executionId EXCEPT ![r] = "none"]
  /\ inFlightItem' = [inFlightItem EXCEPT ![r] = "none"]
  /\ indeterminateItems' = [indeterminateItems EXCEPT ![r] = {}]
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
  /\ executionId' = [executionId EXCEPT ![target] = "none"]
  /\ inFlightItem' = [inFlightItem EXCEPT ![target] = "none"]
  /\ indeterminateItems' = [indeterminateItems EXCEPT ![target] = {}]
  /\ UNCHANGED <<protocolConfig, protocolDataset, configProductContext>>

Start(r, execution) ==
  /\ r \in Runs
  /\ execution \in Runs
  /\ status[r] = "planned"
  /\ status' = [status EXCEPT ![r] = "running"]
  /\ executionId' = [executionId EXCEPT ![r] = execution]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults, inFlightItem, indeterminateItems>>

StartItem(r, item) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ inFlightItem[r] = "none"
  /\ item \in DatasetItemsByRevision[runDataset[r]]
  /\ item \notin runResults[r]
  /\ item \notin indeterminateItems[r]
  /\ inFlightItem' = [inFlightItem EXCEPT ![r] = item]
  /\ UNCHANGED <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults, executionId, indeterminateItems>>

AppendResult(r, item, execution) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ executionId[r] = execution
  /\ inFlightItem[r] = item
  /\ item \in DatasetItemsByRevision[runDataset[r]]
  /\ item \notin runResults[r]
  /\ runResults' = [runResults EXCEPT ![r] = @ \cup {item}]
  /\ inFlightItem' = [inFlightItem EXCEPT ![r] = "none"]
  /\ UNCHANGED <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, executionId, indeterminateItems>>

Complete(r, execution) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ executionId[r] = execution
  /\ inFlightItem[r] = "none"
  /\ indeterminateItems[r] = {}
  /\ runResults[r] = DatasetItemsByRevision[runDataset[r]]
  /\ status' = [status EXCEPT ![r] = "completed"]
  /\ executionId' = [executionId EXCEPT ![r] = "none"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults, inFlightItem, indeterminateItems>>

Fail(r, execution) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ executionId[r] = execution
  /\ status' = [status EXCEPT ![r] = "failed"]
  /\ indeterminateItems' = [indeterminateItems EXCEPT ![r] = IF inFlightItem[r] = "none" THEN @ ELSE @ \cup {inFlightItem[r]}]
  /\ inFlightItem' = [inFlightItem EXCEPT ![r] = "none"]
  /\ executionId' = [executionId EXCEPT ![r] = "none"]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults>>

Recover(r, execution) == Fail(r, execution)

Resume(r, execution) ==
  /\ r \in Runs
  /\ execution \in Runs
  /\ status[r] = "failed"
  /\ inFlightItem[r] = "none"
  /\ indeterminateItems[r] = {}
  /\ ~(\E target \in Runs : replayOf[target] = r)
  /\ status' = [status EXCEPT ![r] = "running"]
  /\ executionId' = [executionId EXCEPT ![r] = execution]
  /\ UNCHANGED <<runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults, inFlightItem, indeterminateItems>>

RetryItem(r, item) ==
  /\ r \in Runs
  /\ status[r] = "failed"
  /\ item \in indeterminateItems[r]
  /\ indeterminateItems' = [indeterminateItems EXCEPT ![r] = @ \ {item}]
  /\ UNCHANGED <<status, runConfig, runDataset, runProtocol, protocolConfig, protocolDataset,
                  configProductContext, runProductContext, replayOf, runResults, executionId, inFlightItem>>

Cancel(r, execution) ==
  /\ r \in Runs
  /\ status[r] = "running"
  /\ executionId[r] = execution
  /\ status' = [status EXCEPT ![r] = "cancelled"]
  /\ indeterminateItems' = [indeterminateItems EXCEPT ![r] = IF inFlightItem[r] = "none" THEN @ ELSE @ \cup {inFlightItem[r]}]
  /\ inFlightItem' = [inFlightItem EXCEPT ![r] = "none"]
  /\ executionId' = [executionId EXCEPT ![r] = "none"]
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
  /\ executionId' = [r \in Runs |-> IF r \in targets THEN "none" ELSE executionId[r]]
  /\ inFlightItem' = [r \in Runs |-> IF r \in targets THEN "none" ELSE inFlightItem[r]]
  /\ indeterminateItems' = [r \in Runs |-> IF r \in targets THEN {} ELSE indeterminateItems[r]]
  /\ UNCHANGED <<protocolConfig, protocolDataset, configProductContext>>

PlanAny ==
  \/ \E r \in Runs, p \in ProtocolRevisions, c \in ConfigRevisions, d \in DatasetRevisions :
      PlanRun(r, p, c, d)
  \/ \E p \in ProtocolRevisions :
      \E configByRun \in [BatchTargets -> protocolConfig[p]] :
        PlanProtocolRuns(BatchTargets, p, configByRun)

ReplayAny ==
  \E source \in Runs, target \in Runs : ReplayRun(source, target)

StartItemAny ==
  \E r \in Runs, item \in DatasetItems : StartItem(r, item)

CheckpointAny ==
  \E r \in Runs, item \in DatasetItems, execution \in Runs : AppendResult(r, item, execution)

RetryAny ==
  \E r \in Runs, item \in DatasetItems : RetryItem(r, item)

LifecycleNext ==
  \E r \in Runs, execution \in Runs :
    Start(r, execution) \/ Complete(r, execution) \/ Fail(r, execution)
    \/ Recover(r, execution) \/ Resume(r, execution) \/ Cancel(r, execution)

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
  (PlanAny \/ ReplayAny \/ StartItemAny \/ CheckpointAny \/ RetryAny \/ LifecycleNext)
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

RunItemAttemptStateValid ==
  \A r \in Runs :
    /\ (inFlightItem[r] = "none" \/ inFlightItem[r] \in DatasetItemsByRevision[runDataset[r]])
    /\ (inFlightItem[r] = "none" \/ status[r] = "running")
    /\ indeterminateItems[r] \subseteq DatasetItemsByRevision[runDataset[r]]
    /\ (indeterminateItems[r] = {} \/ status[r] \in {"failed", "cancelled"})
    /\ inFlightItem[r] \notin runResults[r]
    /\ indeterminateItems[r] \cap runResults[r] = {}
    /\ (inFlightItem[r] = "none" \/ inFlightItem[r] \notin indeterminateItems[r])

ExecutionLeaseMatchesStatus ==
  \A r \in Runs :
    IF status[r] = "running" THEN executionId[r] \in Runs ELSE executionId[r] = "none"

CompletedRunHasNoUncertainItems ==
  \A r \in Runs : status[r] = "completed" =>
    /\ inFlightItem[r] = "none"
    /\ indeterminateItems[r] = {}

NoUnexpectedDeadlock ==
  (\E r \in Runs : status[r] \notin Terminal) => ENABLED Next

TerminalQuiescence ==
  (\A r \in Runs : status[r] \in Terminal)
  /\ (\A r \in Runs : status[r] = "failed" =>
      /\ (\E target \in Runs : replayOf[target] = r)
      /\ indeterminateItems[r] = {})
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
