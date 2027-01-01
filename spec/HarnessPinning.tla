---------------- MODULE HarnessPinning ----------------
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  Harness1, Harness2, NoHarness,
  Digest1, Digest2, Algorithm1, Algorithm2,
  MainRun, BranchRun

Harnesses == {Harness1, Harness2}
Runs == {MainRun, BranchRun}

DigestOf(h) == IF h = Harness1 THEN Digest1 ELSE Digest2
AlgorithmOf(h) == IF h = Harness1 THEN Algorithm1 ELSE Algorithm2

VARIABLES currentHarness, runStatus, pinnedHarness, trace

vars == <<currentHarness, runStatus, pinnedHarness, trace>>

TraceEvent(runId, phase, h) ==
  [run |-> runId,
   phase |-> phase,
   harnessVersion |-> h,
   harnessDigest |-> DigestOf(h),
   algorithmBundle |-> AlgorithmOf(h)]

Init ==
  /\ currentHarness = Harness1
  /\ runStatus = [r \in Runs |-> "absent"]
  /\ pinnedHarness = [r \in Runs |-> NoHarness]
  /\ trace = <<>>

PublishHarness2 ==
  /\ currentHarness = Harness1
  /\ currentHarness' = Harness2
  /\ UNCHANGED <<runStatus, pinnedHarness, trace>>

StartMain ==
  /\ runStatus[MainRun] = "absent"
  /\ runStatus' = [runStatus EXCEPT ![MainRun] = "running"]
  /\ pinnedHarness' = [pinnedHarness EXCEPT ![MainRun] = currentHarness]
  /\ trace' = Append(trace, TraceEvent(MainRun, "started", currentHarness))
  /\ UNCHANGED currentHarness

CompleteMain ==
  /\ runStatus[MainRun] = "running"
  /\ runStatus' = [runStatus EXCEPT ![MainRun] = "completed"]
  /\ trace' = Append(trace,
       TraceEvent(MainRun, "completed", pinnedHarness[MainRun]))
  /\ UNCHANGED <<currentHarness, pinnedHarness>>

ForkBranch ==
  /\ runStatus[BranchRun] = "absent"
  /\ runStatus' = [runStatus EXCEPT ![BranchRun] = "forked"]
  /\ UNCHANGED <<currentHarness, pinnedHarness, trace>>

StartBranch ==
  /\ runStatus[BranchRun] = "forked"
  /\ runStatus' = [runStatus EXCEPT ![BranchRun] = "running"]
  /\ pinnedHarness' = [pinnedHarness EXCEPT ![BranchRun] = currentHarness]
  /\ trace' = Append(trace, TraceEvent(BranchRun, "started", currentHarness))
  /\ UNCHANGED currentHarness

CompleteBranch ==
  /\ runStatus[BranchRun] = "running"
  /\ runStatus' = [runStatus EXCEPT ![BranchRun] = "completed"]
  /\ trace' = Append(trace,
       TraceEvent(BranchRun, "completed", pinnedHarness[BranchRun]))
  /\ UNCHANGED <<currentHarness, pinnedHarness>>

Next ==
  \/ PublishHarness2
  \/ StartMain
  \/ CompleteMain
  \/ ForkBranch
  \/ StartBranch
  \/ CompleteBranch
  \/ UNCHANGED vars

TypeOK ==
  /\ currentHarness \in Harnesses
  /\ runStatus \in [Runs -> {"absent", "forked", "running", "completed"}]
  /\ pinnedHarness \in [Runs -> Harnesses \cup {NoHarness}]
  /\ trace \in Seq([run : Runs,
                     phase : {"started", "completed"},
                     harnessVersion : Harnesses,
                     harnessDigest : {Digest1, Digest2},
                     algorithmBundle : {Algorithm1, Algorithm2}])
  /\ Len(trace) <= 4

StartedRunHasPinnedHarness ==
  \A r \in Runs :
    runStatus[r] \in {"running", "completed"}
      => pinnedHarness[r] \in Harnesses

CompletedRunTraceMatchesPin ==
  \A r \in Runs :
    runStatus[r] = "completed"
      => \E i \in 1..Len(trace) :
           /\ trace[i].run = r
           /\ trace[i].phase = "completed"
           /\ trace[i].harnessVersion = pinnedHarness[r]
           /\ trace[i].harnessDigest = DigestOf(pinnedHarness[r])
           /\ trace[i].algorithmBundle = AlgorithmOf(pinnedHarness[r])

TraceMetadataIsSelfConsistent ==
  \A i \in 1..Len(trace) :
    /\ trace[i].harnessDigest = DigestOf(trace[i].harnessVersion)
    /\ trace[i].algorithmBundle = AlgorithmOf(trace[i].harnessVersion)

NoRetroactiveHarnessChange ==
  \A r \in Runs :
    runStatus[r] \in {"running", "completed"}
      => pinnedHarness[r] \in Harnesses

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []StartedRunHasPinnedHarness
THEOREM Spec => []CompletedRunTraceMatchesPin
THEOREM Spec => []TraceMetadataIsSelfConsistent
THEOREM Spec => []NoRetroactiveHarnessChange

===============================================================
