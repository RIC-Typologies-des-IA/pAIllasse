---------------- MODULE ExperimentRevisionLifecycle ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Configurations, ConfigurationRevisions, Datasets, DatasetRevisions, ProductContexts
None == "none"

ASSUME Configurations # {} /\ ConfigurationRevisions # {} /\ Datasets # {}
  /\ DatasetRevisions # {} /\ ProductContexts # {}

VARIABLES
  configHead, configRevisionState, configRevisionOwner, configRevisionParent, configProductContext,
  datasetHead, datasetRevisionState, datasetRevisionOwner, datasetRevisionParent, datasetDerivedFrom

vars == <<configHead, configRevisionState, configRevisionOwner, configRevisionParent, configProductContext,
  datasetHead, datasetRevisionState, datasetRevisionOwner, datasetRevisionParent, datasetDerivedFrom>>

Init ==
  /\ configHead = [c \in Configurations |-> None]
  /\ configRevisionState = [r \in ConfigurationRevisions |-> "absent"]
  /\ configRevisionOwner = [r \in ConfigurationRevisions |-> None]
  /\ configRevisionParent = [r \in ConfigurationRevisions |-> None]
  /\ configProductContext \in [ConfigurationRevisions -> ProductContexts]
  /\ datasetHead = [d \in Datasets |-> None]
  /\ datasetRevisionState = [r \in DatasetRevisions |-> "absent"]
  /\ datasetRevisionOwner = [r \in DatasetRevisions |-> None]
  /\ datasetRevisionParent = [r \in DatasetRevisions |-> None]
  /\ datasetDerivedFrom = [r \in DatasetRevisions |-> {}]

CreateConfigurationRevision(configuration, revision, parent, context) ==
  /\ configuration \in Configurations
  /\ revision \in ConfigurationRevisions
  /\ configRevisionState[revision] = "absent"
  /\ context \in ProductContexts
  /\ (parent = None \/ (parent \in ConfigurationRevisions
      /\ configRevisionState[parent] = "created"
      /\ configRevisionOwner[parent] = configuration))
  /\ configRevisionState' = [configRevisionState EXCEPT ![revision] = "created"]
  /\ configRevisionOwner' = [configRevisionOwner EXCEPT ![revision] = configuration]
  /\ configRevisionParent' = [configRevisionParent EXCEPT ![revision] = parent]
  /\ configProductContext' = [configProductContext EXCEPT ![revision] = context]
  /\ configHead' = [configHead EXCEPT ![configuration] = revision]
  /\ UNCHANGED <<datasetHead, datasetRevisionState, datasetRevisionOwner, datasetRevisionParent, datasetDerivedFrom>>

CreateDatasetRevision(dataset, revision, parent, derivedFrom) ==
  /\ dataset \in Datasets
  /\ revision \in DatasetRevisions
  /\ datasetRevisionState[revision] = "absent"
  /\ derivedFrom \subseteq {r \in DatasetRevisions : datasetRevisionState[r] = "created"}
  /\ (parent = None \/ (parent \in DatasetRevisions
      /\ datasetRevisionState[parent] = "created"
      /\ datasetRevisionOwner[parent] = dataset))
  /\ datasetRevisionState' = [datasetRevisionState EXCEPT ![revision] = "created"]
  /\ datasetRevisionOwner' = [datasetRevisionOwner EXCEPT ![revision] = dataset]
  /\ datasetRevisionParent' = [datasetRevisionParent EXCEPT ![revision] = parent]
  /\ datasetDerivedFrom' = [datasetDerivedFrom EXCEPT ![revision] = derivedFrom]
  /\ datasetHead' = [datasetHead EXCEPT ![dataset] = revision]
  /\ UNCHANGED <<configHead, configRevisionState, configRevisionOwner, configRevisionParent, configProductContext>>

Next ==
  \/ \E c \in Configurations, r \in ConfigurationRevisions, p \in ConfigurationRevisions \cup {None}, x \in ProductContexts :
      CreateConfigurationRevision(c, r, p, x)
  \/ \E d \in Datasets, r \in DatasetRevisions, p \in DatasetRevisions \cup {None}, sources \in SUBSET DatasetRevisions :
      CreateDatasetRevision(d, r, p, sources)

NoConfigurationRevisionMutation ==
  \A r \in ConfigurationRevisions : configRevisionState[r] = "created" =>
    /\ configRevisionState'[r] = configRevisionState[r]
    /\ configRevisionOwner'[r] = configRevisionOwner[r]
    /\ configRevisionParent'[r] = configRevisionParent[r]
    /\ configProductContext'[r] = configProductContext[r]

NoDatasetRevisionMutation ==
  \A r \in DatasetRevisions : datasetRevisionState[r] = "created" =>
    /\ datasetRevisionState'[r] = datasetRevisionState[r]
    /\ datasetRevisionOwner'[r] = datasetRevisionOwner[r]
    /\ datasetRevisionParent'[r] = datasetRevisionParent[r]
    /\ datasetDerivedFrom'[r] = datasetDerivedFrom[r]

NoCrossConfigurationParent ==
  \A r \in ConfigurationRevisions :
    configRevisionParent[r] = None
    \/ (configRevisionState[configRevisionParent[r]] = "created"
        /\ configRevisionOwner[configRevisionParent[r]] = configRevisionOwner[r])

NoCrossDatasetParent ==
  \A r \in DatasetRevisions :
    datasetRevisionParent[r] = None
    \/ (datasetRevisionState[datasetRevisionParent[r]] = "created"
        /\ datasetRevisionOwner[datasetRevisionParent[r]] = datasetRevisionOwner[r])

ConfigurationHeadsValid ==
  \A c \in Configurations :
    configHead[c] = None
    \/ (configRevisionState[configHead[c]] = "created" /\ configRevisionOwner[configHead[c]] = c)

DatasetHeadsValid ==
  \A d \in Datasets :
    datasetHead[d] = None
    \/ (datasetRevisionState[datasetHead[d]] = "created" /\ datasetRevisionOwner[datasetHead[d]] = d)

DatasetDerivationReferencesValid ==
  \A r \in DatasetRevisions :
    datasetDerivedFrom[r] \subseteq {source \in DatasetRevisions : datasetRevisionState[source] = "created"}

ConfigParents(r) ==
  IF configRevisionParent[r] = None THEN {} ELSE {configRevisionParent[r]}

DatasetParents(r) ==
  (IF datasetRevisionParent[r] = None THEN {} ELSE {datasetRevisionParent[r]}) \cup datasetDerivedFrom[r]

RECURSIVE ConfigReachable(_, _)
ConfigReachable(from, target) ==
  \/ target \in ConfigParents(from)
  \/ \E parent \in ConfigParents(from) : ConfigReachable(parent, target)

RECURSIVE DatasetReachable(_, _)
DatasetReachable(from, target) ==
  \/ target \in DatasetParents(from)
  \/ \E parent \in DatasetParents(from) : DatasetReachable(parent, target)

NoConfigurationRevisionCycles ==
  \A r \in ConfigurationRevisions : ~ConfigReachable(r, r)

NoDatasetRevisionCycles ==
  \A r \in DatasetRevisions : ~DatasetReachable(r, r)

RevisionImmutability == [][NoConfigurationRevisionMutation /\ NoDatasetRevisionMutation]_vars

Spec == Init /\ [][Next]_vars

THEOREM Spec => []ConfigurationHeadsValid
THEOREM Spec => []DatasetHeadsValid

============================================================
