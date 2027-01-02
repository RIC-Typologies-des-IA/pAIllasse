# Modèle formel des expériences pAIllasse

Statut : spécification initiale implémentée comme modèle de transition exécutable ; modèle TLA+ complémentaire fourni. Les contrats applicatifs existants restent en cours de migration vers ce modèle.

## 1. Usage visé

```js
let state = createFormalExperimentState();
state = applyExperimentCommand(state, { type: "CREATE_EXPERIENCE", experienceId: "e1" });
state = applyExperimentCommand(state, { type: "CREATE_CONFIGURATION", configurationId: "cfgA", experienceId: "e1", revisionId: "cfgA-r1", content: { prompt: "A" } });
state = applyExperimentCommand(state, { type: "CREATE_DATASET", datasetId: "d1", revisionId: "d1-r1", items: ["case-1"] });
state = applyExperimentCommand(state, { type: "CREATE_PROTOCOL", experienceId: "e1", protocolId: "p1", revisionId: "p1-r1", configurationRevisionIds: ["cfgA-r1"], datasetRevisionId: "d1-r1" });
state = applyExperimentCommand(state, { type: "PLAN_RUN", runId: "run-A-1", protocolRevisionId: "p1-r1", configurationRevisionId: "cfgA-r1", datasetRevisionId: "d1-r1" });
```

Le modèle est pur : une commande valide retourne un nouvel état ; une commande invalide lève une erreur et ne modifie pas l'état d'entrée.

## 2. Identité logique et révision

Les objets logiques (`Experience`, `Configuration`, `Dataset`, `Protocol`, `WorkSession`) portent une identité durable. Une révision est un snapshot immuable, identifié indépendamment. Une modification ajoute une révision et déplace éventuellement un pointeur `headRevisionId`. Elle ne réécrit jamais une révision antérieure. Le pointeur de tête n'est qu'une commodité éditoriale ; les runs et protocoles référencent toujours des révisions explicites. Les empreintes calculées dans le noyau sont des fingerprints non cryptographiques pour comparer les snapshots : elles ne remplacent pas une empreinte SHA-256 calculée à la frontière d'archivage/export. Les secrets ne sont jamais intégrés aux snapshots ; le noyau rejette les champs bruts de clés API, tokens et mots de passe.

Les variantes concurrentes peuvent être des identités de configuration distinctes ou des révisions sœurs d'une même identité. Elles ne se remplacent pas automatiquement.

## 3. États d'un run

```text
planned -> running -> completed
                   -> failed
                   -> cancelled
planned -> cancelled
```

Les états terminaux sont `completed`, `failed` et `cancelled`. Ils sont immuables. Une nouvelle tentative est un nouveau run, relié au précédent par `replayOfRunId` ou `retryOfRunId` (le modèle initial utilise `replayOfRunId`).

## 4. Rejeu

Un rejeu est une nouvelle activité. Par défaut, il réutilise les mêmes révisions de protocole, configuration et dataset que le run source. Une substitution de configuration ou dataset doit être explicite. Le run source n'est jamais modifié.

Plusieurs replays peuvent être planifiés en parallèle, même s'ils partagent les mêmes révisions d'entrée. L'idempotence est fournie par une clé de commande facultative ; la réutilisation d'une même clé avec une commande différente est rejetée.

## 5. Contrat des transitions

| Commande | Préconditions | Effet autorisé |
|---|---|---|
| `CREATE_EXPERIENCE` | Identifiant inédit | Crée l'identité et sa première révision |
| `REVISE_EXPERIENCE` | Expérience existante ; parent absent ou révision de la même expérience | Ajoute une révision ; ne réécrit pas les anciennes |
| `CREATE_CONFIGURATION` | Expérience existante ; identifiant inédit | Crée l'identité et sa première révision, avec contexte produit facultatif |
| `REVISE_CONFIGURATION` | Configuration existante ; parent absent ou révision de la même configuration | Ajoute une révision ; les révisions sœurs peuvent coexister |
| `CREATE_DATASET` / `REVISE_DATASET` | Dataset existant pour une révision ; sources déjà existantes ; session source fermée si présente | Ajoute une révision avec manifeste d'éléments et provenance de dérivation |
| `CREATE_PROTOCOL` / `REVISE_PROTOCOL` | Expérience, révisions de configuration et dataset existants, cohérents avec l'expérience | Fige la comparaison, les conditions et les références exactes |
| `CREATE_WORK_SESSION` | Expérience existante ; configuration facultative appartenant à cette expérience | Ouvre une session active |
| `CLOSE_WORK_SESSION` | Session active | Ferme définitivement la session ; permet ensuite de la figer en dataset |
| `PLAN_RUN` | Protocole existant ; configuration déclarée par ce protocole ; dataset identique à celui du protocole | Crée un Run planifié avec toutes ses références et son contexte produit |
| `PLAN_PROTOCOL_RUNS` | Un run fourni pour chaque configuration du protocole, sans doublon | Planifie tout le lot sous un `batchId` unique dans une seule transaction ; aucune exécution partielle n'est persistée si un élément est invalide |
| `REPLAY_PROTOCOL_RUNS` | Batch source complet ; tous ses runs sont terminaux ; un nouvel identifiant par configuration | Rejoue atomiquement toutes les configurations du batch source, en conservant la filiation run-à-run et le même protocole/dataset |
| `REPLAY_RUN` | Run source terminal ; nouvel identifiant | Crée un nouveau Run indépendant, lié au run source |
| `START_RUN` | Run planifié | Passe à running |
| `FINISH_RUN` | Run running | Passe à completed et enregistre le résultat |
| `FAIL_RUN` | Run running | Passe à failed |
| `CANCEL_RUN` | Run planned ou running | Passe à cancelled |
| `EVALUATE_RUN` | Run completed | Ajoute une évaluation indépendante du Run |

Chaque commande est validée sur une copie de l'état. Une erreur de précondition, de référence, de cycle, d'empreinte, de portée produit ou de sérialisation annule l'opération entière. La persistance exécute la réduction et l'écriture dans la même transaction IndexedDB.

## 6. Invariants vérifiés par le moteur

- unicité des identifiants de chaque collection ;
- absence de cycles dans les lignées de révisions et les dérivations de datasets ;
- références valides et révisions rattachées à leur identité logique ;
- protocole lié à des révisions existantes ;
- run lié à des révisions existantes ;
- run planifié capturant les révisions exactes ;
- transitions d'état légales uniquement ;
- aucun changement de révision après création ;
- aucun rejeu qui réutilise l'identifiant du run source ;
- aucune suppression ou modification rétroactive d'un run terminal ;
- aucune dérivation cyclique de datasets ;
- idempotence des commandes identiques.

## 7. Frontières avec les moteurs actuels

Le moteur `browser/src/experiments/engine.js` conserve aujourd'hui branches de conversation, snapshots et runs dans une même structure. Il reste utile pour l'expérience conversationnelle, mais ne doit pas devenir l'autorité sur les identités de configurations, datasets et protocoles.

Le modèle formel est un noyau de domaine séparé, persisté sous `formal-experiments:<projectId>` par `browser/src/experiments/formal-store.js`. Les commandes sont appliquées dans une transaction IndexedDB atomique au moyen de `updateSetting`, ce qui protège les mises à jour concurrentes. L'adaptateur vérifie également que le `productId` du descripteur épinglé correspond au produit qui possède le magasin ; une commande inter-produit est rejetée et la transaction est annulée. Le moteur historique de branches coexiste encore avec ce noyau. Le panneau Expérimentations fournit un parcours explicite d'inventaire, de décisions, de dry-run et de commit atomique depuis sa clé historique vers le magasin formel. Les données existantes restent sous leur clé historique et ne sont jamais réinterprétées silencieusement ; aucun import automatique au démarrage n'est effectué.

## 8. Modèle TLA+

`specs/ExperimentLifecycle.tla` décrit les transitions de run, la conservation du contexte de produit/extension associé à la révision de configuration, la planification atomique d'un lot de runs parallèles, le rejeu individuel de runs terminaux et les propriétés de non-altération des bindings. Le rejeu complet d'un batch (`REPLAY_PROTOCOL_RUNS`) est vérifié par les tests de transition JavaScript ; l'abstraction TLC conserve le lot de planification et le rejeu unitaire pour borner l'espace d'états. `specs/ExperimentRevisionLifecycle.tla` vérifie séparément la création des révisions de configuration et de dataset, les pointeurs de tête, l'immuabilité, les liens de parenté, les dérivations et l'absence de cycles. Le fichier `specs/ExperimentLifecycle.cfg` fournit une instance finie de vérification. La CI télécharge TLA+ Tools 1.8.0, vérifie l'empreinte SHA-256 officielle de l'asset TLA+, exécute SANY puis TLC sur les deux modèles bornés (cycle des runs et cycle des révisions/datasets). Le contrôle automatique des deadlocks est désactivé parce que les états où tous les runs sont terminaux sont volontairement quiescents. Deux propriétés TLA+ explicites compensent ce réglage : tout état comportant au moins un run non terminal doit avoir une transition activable (`NoUnexpectedDeadlock`), et un état où tous les runs sont terminaux doit être quiescent (`TerminalQuiescence`). Les invariants de références, de bindings, de statuts et de rejeu restent également vérifiés. Les tests JavaScript restent exécutables avec Node sans dépendance supplémentaire.

## Capture d'éléments et constitution d'un Dataset

Une WorkSession active accepte des éléments par la transition `APPEND_WORK_SESSION_ITEM`. Chaque élément reçoit un identifiant unique, un payload JSON, une provenance de source facultative et des métadonnées de capture. Les éléments sont append-only : aucun mécanisme de modification ou de suppression n'est exposé par le modèle. La clôture interdit toute nouvelle capture.

Après clôture, `CREATE_DATASET_FROM_WORK_SESSION` fige tous les éléments ou une sélection explicite dans une nouvelle révision de Dataset. Les payloads sont copiés, les identifiants et la date de capture sont conservés, et la révision garde le lien vers la WorkSession source. Les règles de compatibilité JSON et de rejet des secrets s'appliquent avant persistance.

L'interface Expérimentations permet de capturer un objet JSON dans une session active, de la clôturer puis de créer le Dataset correspondant. Elle permet aussi de créer des configurations versionnées et des variantes sœurs, en conservant le contexte produit épinglé à la création. Le constructeur de protocole lie explicitement une révision d'expérience, un Dataset et une sélection de révisions de configuration ; il planifie ensuite un batch atomique comprenant un Run par variante. Cette première interface est volontairement explicite : elle ne collecte pas automatiquement les conversations ou les documents existants.

### Exécution d'un Run

Une révision de configuration peut embarquer un snapshot non secret du profil d'inférence (inferenceProfile), un prompt système et des paramètres. Le profil contient notamment le fournisseur, le modèle, l'endpoint et une référence de credential ; le secret lui-même reste dans le coffre chiffré IndexedDB et n'entre jamais dans le modèle formel. Au moment de planifier le batch, les paramètres effectifs sont copiés dans chaque Run.

executeExperimentDataset consomme la révision de configuration, la révision de Dataset et les paramètres effectifs épinglés dans le Run. Chaque élément doit contenir messages, input ou content. Pour chaque élément, l'adaptateur construit le contexte de messages, résout le credential à la frontière, puis appelle le registre générique d'inférence. Les réponses sont conservées dans le résultat du Run avec l'identifiant de l'élément source. Les exécutions sont séquentielles et limitées à la tâche LLM dans cette première tranche.

Le cycle de statut est explicite : START_RUN, appels fournisseur, puis FINISH_RUN ; toute erreur fournisseur ou de validation déclenche FAIL_RUN. Aucun résultat n'est simulé. La capture incrémentale des sorties, la reprise après interruption du navigateur et l'annulation utilisateur ne sont pas encore implémentées : un Run interrompu peut rester à l'état running et doit être traité explicitement avant rejeu.

## 9. Non-objectifs

- promettre une reproductibilité bit-à-bit des fournisseurs distants ;
- archiver des secrets ou clés API ;
- imposer Git comme moteur de collaboration ;
- imposer une progression linéaire entre variantes de configuration ;
- assimiler une branche de conversation à une expérience scientifique ;
- assimiler une exécution à une évaluation humaine.


### Checkpoints, reprise et annulation

Les réponses sont enregistrées une par une dans le Run via APPEND_RUN_RESULT, avant de lancer l'élément suivant. Chaque checkpoint est rattaché à un identifiant d'élément de la révision de Dataset épinglée ; les doublons et les éléments étrangers sont refusés. Un Run ne peut passer à completed que si chaque élément du Dataset possède exactement un résultat.

En cas d'erreur fournisseur, les résultats déjà enregistrés restent attachés au Run failed. RESUME_RUN reprend ce Run en ignorant les éléments déjà checkpointés. Une annulation explicite conserve également les résultats partiels. Si le navigateur est fermé pendant l'exécution, le Run peut rester running : l'interface propose une récupération explicite vers failed avant reprise. Cette récupération demande une confirmation, car un autre onglet pourrait encore exécuter le Run.

La sémantique est « au moins une tentative » pour l'élément en vol au moment d'une interruption : si le fournisseur a répondu mais que le checkpoint n'a pas été écrit, cet élément sera rejoué. Les fournisseurs externes ne garantissent pas tous l'idempotence des requêtes ; ce cas est signalé plutôt que masqué.

Les Runs historiques sans checkpoint sont normalisés en lecture avec checkpointVersion 0 ; leur résultat agrégé historique reste opaque et inchangé.


### Évaluation et comparaison des variantes

Les Runs terminés peuvent recevoir une évaluation humaine indépendante (note de 0 à 5 et commentaire). L'évaluation est un enregistrement append-only lié au Run, avec l'identité de l'évaluateur et la méthode. Les résultats d'un batch sont présentés dans un tableau comparatif : une ligne par configuration, une colonne par élément du Dataset, et les sorties réellement enregistrées. Les résultats ne sont pas normalisés ni classés automatiquement ; l'interprétation reste explicite.
