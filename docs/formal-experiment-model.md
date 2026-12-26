# Modèle formel des expériences pAIllasse

Statut : spécification initiale implémentée comme modèle de transition exécutable ; modèle TLA+ complémentaire fourni. Les contrats applicatifs existants restent en cours de migration vers ce modèle.

## 1. Usage visé

```js
let state = createFormalExperimentState();
state = applyExperimentCommand(state, { type: "CREATE_EXPERIENCE", experienceId: "e1" });
state = applyExperimentCommand(state, { type: "CREATE_CONFIGURATION", configurationId: "cfgA", experienceId: "e1", revisionId: "cfgA-r1", content: { prompt: "A" } });
state = applyExperimentCommand(state, { type: "CREATE_DATASET", datasetId: "d1", revisionId: "d1-r1", items: ["case-1"] });
state = applyExperimentCommand(state, { type: "CREATE_PROTOCOL", protocolId: "p1", revisionId: "p1-r1", configurationRevisionIds: ["cfgA-r1"], datasetRevisionId: "d1-r1" });
state = applyExperimentCommand(state, { type: "PLAN_RUN", runId: "run-A-1", protocolRevisionId: "p1-r1", configurationRevisionId: "cfgA-r1", datasetRevisionId: "d1-r1" });
```

Le modèle est pur : une commande valide retourne un nouvel état ; une commande invalide lève une erreur et ne modifie pas l'état d'entrée.

## 2. Identité logique et révision

Les objets logiques (`Configuration`, `Dataset`, `Protocol`) portent une identité durable. Une révision est un snapshot immuable, identifié indépendamment. Une modification ajoute une révision et déplace éventuellement un pointeur `headRevisionId`. Elle ne réécrit jamais une révision antérieure. Le pointeur de tête n'est qu'une commodité éditoriale ; les runs et protocoles référencent toujours des révisions explicites. Les empreintes calculées dans le noyau sont des fingerprints non cryptographiques pour comparer les snapshots : elles ne remplacent pas une empreinte SHA-256 calculée à la frontière d'archivage/export. Les secrets ne sont jamais intégrés aux snapshots ; le noyau rejette les champs bruts de clés API, tokens et mots de passe.

Les variantes concurrentes sont des identités de configuration différentes. Elles ne se remplacent pas automatiquement.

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

## 5. Invariants vérifiés par le moteur

- unicité des identifiants de chaque collection ;\n- absence de cycles dans les lignées de révisions et les dérivations de datasets ;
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

## 6. Frontières avec les moteurs actuels

Le moteur `browser/src/experiments/engine.js` conserve aujourd'hui branches de conversation, snapshots et runs dans une même structure. Il reste utile pour l'expérience conversationnelle, mais ne doit pas devenir l'autorité sur les identités de configurations, datasets et protocoles.

Le modèle formel est un noyau de domaine séparé, persisté sous `formal-experiments:<projectId>` par `browser/src/experiments/formal-store.js`. Les commandes sont appliquées dans une transaction IndexedDB atomique au moyen de `updateSetting`, ce qui protège les mises à jour concurrentes. Le moteur historique de branches n'est pas encore migré vers ce noyau. Les données existantes restent sous leur clé historique et doivent être lues comme un format hérité puis transformées explicitement, jamais réinterprétées silencieusement.

## 7. Modèle TLA+

`specs/ExperimentLifecycle.tla` décrit les transitions de run et les propriétés de non-altération des snapshots. Le fichier `specs/ExperimentLifecycle.cfg` fournit une instance finie de vérification. La CI télécharge TLA+ Tools 1.8.0, vérifie l'empreinte SHA-256 officielle de l'asset TLA+, exécute le parseur SANY puis TLC sur le modèle borné. Le contrôle automatique des deadlocks est désactivé parce que les états où tous les runs sont terminaux sont volontairement quiescents. Deux propriétés TLA+ explicites compensent ce réglage : tout état comportant au moins un run non terminal doit avoir une transition activable (`NoUnexpectedDeadlock`), et un état où tous les runs sont terminaux doit être quiescent (`TerminalQuiescence`). Les invariants de références, de bindings, de statuts et de rejeu restent également vérifiés. Les tests JavaScript restent exécutables avec Node sans dépendance supplémentaire.

## 8. Non-objectifs

- promettre une reproductibilité bit-à-bit des fournisseurs distants ;
- archiver des secrets ou clés API ;
- imposer Git comme moteur de collaboration ;
- imposer une progression linéaire entre variantes de configuration ;
- assimiler une branche de conversation à une expérience scientifique ;
- assimiler une exécution à une évaluation humaine.
