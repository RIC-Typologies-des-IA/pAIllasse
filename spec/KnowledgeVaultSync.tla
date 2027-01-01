-------------------- MODULE KnowledgeVaultSync --------------------
EXTENDS Naturals, FiniteSets

CONSTANTS LocalV1, LocalV2, RemoteV1, RemoteV2, NoRevision

Revisions == {LocalV1, LocalV2, RemoteV1, RemoteV2}

VARIABLES localPresent, remotePresent, localRevision, remoteRevision,
          baseLocalRevision, baseRemoteRevision, connected, authorized,
          revoked, acquiredHistory, historyReadable, conflict,
          syncAfterRevoke, lastOperation

vars == <<localPresent, remotePresent, localRevision, remoteRevision,
          baseLocalRevision, baseRemoteRevision, connected, authorized,
          revoked, acquiredHistory, historyReadable, conflict,
          syncAfterRevoke, lastOperation>>

Init ==
  /\ localPresent = TRUE
  /\ remotePresent = TRUE
  /\ localRevision = LocalV1
  /\ remoteRevision = RemoteV1
  /\ baseLocalRevision = LocalV1
  /\ baseRemoteRevision = RemoteV1
  /\ connected = TRUE
  /\ authorized = TRUE
  /\ revoked = FALSE
  /\ acquiredHistory = FALSE
  /\ historyReadable = FALSE
  /\ conflict = FALSE
  /\ syncAfterRevoke = FALSE
  /\ lastOperation = "none"

EditLocal ==
  /\ localPresent
  /\ localRevision = LocalV1
  /\ localRevision' = LocalV2
  /\ UNCHANGED <<localPresent, remotePresent, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, connected,
                 authorized, revoked, acquiredHistory, historyReadable,
                 conflict, syncAfterRevoke, lastOperation>>

EditRemote ==
  /\ remotePresent
  /\ remoteRevision = RemoteV1
  /\ remoteRevision' = RemoteV2
  /\ UNCHANGED <<localPresent, remotePresent, localRevision,
                 baseLocalRevision, baseRemoteRevision, connected,
                 authorized, revoked, acquiredHistory, historyReadable,
                 conflict, syncAfterRevoke, lastOperation>>

Disconnect ==
  /\ connected
  /\ connected' = FALSE
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, authorized, revoked,
                 acquiredHistory, historyReadable, conflict, syncAfterRevoke,
                 lastOperation>>

Reconnect ==
  /\ ~connected
  /\ connected' = TRUE
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, authorized, revoked,
                 acquiredHistory, historyReadable, conflict, syncAfterRevoke,
                 lastOperation>>

Revoke ==
  /\ authorized
  /\ authorized' = FALSE
  /\ revoked' = TRUE
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, connected,
                 acquiredHistory, historyReadable, conflict, syncAfterRevoke,
                 lastOperation>>

AcquireHistoricalVersion ==
  /\ remotePresent
  /\ ~acquiredHistory
  /\ acquiredHistory' = TRUE
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, connected, authorized,
                 revoked, historyReadable, conflict, syncAfterRevoke,
                 lastOperation>>

ReadAcquiredHistory ==
  /\ acquiredHistory
  /\ ~historyReadable
  /\ historyReadable' = TRUE
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, connected, authorized,
                 revoked, acquiredHistory, conflict, syncAfterRevoke,
                 lastOperation>>

PushLocalChange ==
  /\ connected /\ authorized /\ ~revoked
  /\ localPresent /\ remotePresent
  /\ localRevision # baseLocalRevision
  /\ remoteRevision = baseRemoteRevision
  /\ ~conflict
  /\ remoteRevision' = localRevision
  /\ baseLocalRevision' = localRevision
  /\ baseRemoteRevision' = localRevision
  /\ lastOperation' = "push"
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, connected,
                 authorized, revoked, acquiredHistory, historyReadable,
                 conflict, syncAfterRevoke>>

PullRemoteChange ==
  /\ connected /\ authorized /\ ~revoked
  /\ localPresent /\ remotePresent
  /\ remoteRevision # baseRemoteRevision
  /\ localRevision = baseLocalRevision
  /\ ~conflict
  /\ localRevision' = remoteRevision
  /\ baseLocalRevision' = remoteRevision
  /\ baseRemoteRevision' = remoteRevision
  /\ lastOperation' = "pull"
  /\ UNCHANGED <<localPresent, remotePresent, remoteRevision, connected,
                 authorized, revoked, acquiredHistory, historyReadable,
                 conflict, syncAfterRevoke>>

DetectConcurrentConflict ==
  /\ connected /\ authorized /\ ~revoked
  /\ localPresent /\ remotePresent
  /\ localRevision # baseLocalRevision
  /\ remoteRevision # baseRemoteRevision
  /\ localRevision # remoteRevision
  /\ ~conflict
  /\ conflict' = TRUE
  /\ lastOperation' = "conflict"
  /\ UNCHANGED <<localPresent, remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, connected, authorized,
                 revoked, acquiredHistory, historyReadable, syncAfterRevoke>>

RemoveLocalFile ==
  /\ localPresent
  /\ localPresent' = FALSE
  /\ UNCHANGED <<remotePresent, localRevision, remoteRevision,
                 baseLocalRevision, baseRemoteRevision, connected, authorized,
                 revoked, acquiredHistory, historyReadable, conflict,
                 syncAfterRevoke, lastOperation>>

Next ==
  \/ EditLocal
  \/ EditRemote
  \/ Disconnect
  \/ Reconnect
  \/ Revoke
  \/ AcquireHistoricalVersion
  \/ ReadAcquiredHistory
  \/ PushLocalChange
  \/ PullRemoteChange
  \/ DetectConcurrentConflict
  \/ RemoveLocalFile
  \/ UNCHANGED vars

TypeOK ==
  /\ localPresent \in BOOLEAN
  /\ remotePresent \in BOOLEAN
  /\ localRevision \in Revisions
  /\ remoteRevision \in Revisions
  /\ baseLocalRevision \in Revisions
  /\ baseRemoteRevision \in Revisions
  /\ connected \in BOOLEAN
  /\ authorized \in BOOLEAN
  /\ revoked \in BOOLEAN
  /\ acquiredHistory \in BOOLEAN
  /\ historyReadable \in BOOLEAN
  /\ conflict \in BOOLEAN
  /\ syncAfterRevoke \in BOOLEAN
  /\ lastOperation \in {"none", "push", "pull", "conflict"}

NoSilentOverwrite ==
  conflict => localRevision # remoteRevision

MissingLocalFileDoesNotDeleteRemote ==
  ~localPresent => remotePresent

RevocationRemovesAuthorization ==
  revoked => ~authorized

AcquiredHistoryRemainsReadable ==
  historyReadable => acquiredHistory

NoSyncAfterRevocation ==
  revoked => ~syncAfterRevoke

Spec == Init /\ [][Next]_vars

THEOREM Spec => []TypeOK
THEOREM Spec => []NoSilentOverwrite
THEOREM Spec => []MissingLocalFileDoesNotDeleteRemote
THEOREM Spec => []RevocationRemovesAuthorization
THEOREM Spec => []AcquiredHistoryRemainsReadable
THEOREM Spec => []NoSyncAfterRevocation

===============================================================
