# Recherche — modèles formels des expériences, configurations et données

Date de recherche : 2026-12-26  
Périmètre : modèle générique pAIllasse, indépendant des produits.

## Résumé exécutif

Aucun formalisme unique ne couvre à lui seul les besoins de pAIllasse. La conception combine quatre familles complémentaires :

1. **Modèle de domaine et contraintes relationnelles** : définit les objets, identités, cardinalités, références et invariants structurels.
2. **Système de transitions / model checking** : définit les états atteignables et les opérations autorisées, y compris les entrelacements concurrents.
3. **Provenance scientifique** : décrit les entités utilisées, les activités réalisées, les agents responsables et les artefacts produits.
4. **Suivi d'expériences** : apporte des pratiques concrètes de liaison entre runs, paramètres, datasets, métriques et artefacts.

Le choix proposé est une spécification de transition exécutable en JavaScript, utilisée par le domaine applicatif, accompagnée d'un modèle TLA+ pour vérifier les propriétés de sécurité et les scénarios concurrents sur un espace fini. Le graphe de provenance est aligné conceptuellement sur W3C PROV. Les contraintes de domaine restent explicites et ne sont pas déléguées au seul format de provenance.

## 1. Modélisation de provenance : W3C PROV

### PROV-DM

Le W3C PROV Data Model distingue :
- **Entity** : chose dont on décrit la provenance (configuration révisée, document, dataset révisé, protocole, résultat) ;
- **Activity** : opération qui utilise ou génère des entités (édition, dérivation de dataset, exécution, évaluation) ;
- **Agent** : personne, équipe ou logiciel responsable ;
- **Usage / Generation / Derivation / Association / Attribution** : relations décrivant l'utilisation, la production, la dérivation et la responsabilité.

Ce modèle est adapté à pAIllasse parce qu'il permet de décrire un run comme une activité qui utilise des révisions précises de configuration, protocole et dataset et génère des résultats. PROV distingue également une entité évolutive de ses états particuliers : chaque révision immuable doit être représentée comme une entité distincte.

PROV-DM est volontairement générique. Il ne définit pas les règles métier qui rendent une exécution autorisée : ces règles doivent être spécifiées par pAIllasse.

### PROV-Constraints et PROV-SEM

PROV-Constraints définit des contraintes de validité sur les graphes de provenance, notamment la cohérence temporelle entre génération et utilisation. PROV-SEM donne une sémantique formelle aux structures du modèle. Ces documents montrent qu'une provenance n'est pas seulement une liste d'événements : elle doit satisfaire des contraintes vérifiables.

**Apport retenu** : représenter les révisions comme entités immuables et les modifications/exécutions/dérivations comme activités. Ajouter une validation de graphe : références existantes, absence de cycles de dérivation, ordre temporel cohérent, et provenance complète des runs.

Références :
- W3C, *PROV-DM: The PROV Data Model*, Recommendation, 30 avril 2013 : https://www.w3.org/TR/prov-dm/
- W3C, *Constraints of the PROV Data Model* : https://www.w3.org/TR/prov-constraints/
- W3C, *Semantics of the PROV Data Model* : https://www.w3.org/TR/prov-sem/
- W3C, *PROV Primer* : https://www.w3.org/TR/prov-primer/

## 2. Modélisation d'états et de transitions : TLA+

TLA+ décrit un système par :
- un prédicat d'état initial ;
- une relation `Next` qui définit les transitions possibles ;
- des invariants de sécurité ;
- des propriétés temporelles (vivacité, progression, équité).

Le model checker TLC explore les états atteignables d'une instance finie et peut trouver des contre-exemples à un invariant ou une propriété temporelle. Le model checking n'est pas une preuve universelle sur des domaines infinis : il vérifie l'instance bornée décrite, ce qui en fait un outil puissant pour découvrir les erreurs d'enchaînement et de concurrence.

**Apport retenu** : exprimer l'immuabilité des révisions et des runs, la validité des références, la séparation entre modifications de configuration et exécutions existantes, les transitions de cycle de vie d'un run et l'indépendance des replays parallèles. Une spécification TLA+ sera conservée près du code ; une instance bornée devra être exécutée avec TLC dans la CI lorsque l'outil sera disponible dans le runner.

Références :
- Leslie Lamport, *Specifying Systems* (2002) : https://lamport.org/tla/book.html
- Lamport, *Modeling Concurrent Systems* : https://lamport.org/tla/high-level-view.html
- Yu, Manolios, Lamport, *Model Checking TLA+ Specifications* : https://lamport.azurewebsites.net/pubs/yuanyu-model-checking.pdf
- TLA+ Tools / TLC : https://lamport.org/tla/tools.html

## 3. Modélisation relationnelle : Alloy

Alloy est un langage de modélisation relationnelle avec analyseur de modèles. Il est adapté aux structures comportant des références, des ensembles et des cardinalités, et à la recherche de contre-exemples dans un univers borné.

**Apport retenu** : Alloy serait pertinent pour vérifier les contraintes structurelles du graphe (identités, relations, dérivations et absence de cycles). Il est complémentaire de TLA+ : Alloy explore principalement des structures relationnelles, TLA+ des comportements et des transitions. Il n'est pas nécessaire d'introduire immédiatement un second modèle exécutable si la duplication des invariants devient coûteuse. Une spécification Alloy pourra être ajoutée si les contraintes du graphe deviennent difficiles à couvrir par le modèle de transitions et les tests.

Référence :
- Daniel Jackson, *Software Abstractions: Logic, Language, and Analysis*, MIT Press : https://alloytools.org/book.html
- Alloy Analyzer : https://alloytools.org/

## 4. Méthodes algébriques et workflows scientifiques

Les travaux sur les *Algebraic Experiment Lines* (AEL) proposent une algèbre de workflows centrée sur les données afin de relier la définition abstraite d'une expérience aux workflows dérivés et à leurs exécutions. Ils cherchent explicitement à préserver la provenance entre le niveau conceptuel de l'expérience et les exécutions concrètes.

**Apport retenu** : le protocole expérimental doit pouvoir décrire un plan d'exécution abstrait, puis référencer les runs qui en résultent. Un protocole ne doit pas être confondu avec une exécution particulière.

Référence :
- *Deriving scientific workflows from algebraic experiment lines: A practical approach*, Future Generation Computer Systems (2017) : https://www.sciencedirect.com/science/article/abs/pii/S0167739X1630276X

## 5. Suivi opérationnel d'expériences : MLflow

MLflow distingue les expériences, les runs, les paramètres, les métriques et les artefacts. Son suivi de datasets associe aux entrées un nom, une empreinte, un schéma, un profil et une source. Ces concepts fournissent un retour d'expérience industriel utile, mais MLflow est un système de tracking et non une spécification formelle de toutes les transitions autorisées.

**Apport retenu** : conserver avec chaque run les références et empreintes des entrées, les paramètres effectifs, les métriques, les traces et les artefacts. Ne pas adopter MLflow comme dépendance d'exécution de la PWA.

Références :
- MLflow Tracking : https://mlflow.org/docs/latest/ml/tracking/
- MLflow Dataset Tracking : https://mlflow.org/docs/latest/ml/dataset/

## 6. Comparaison des approches

| Approche | Question traitée | Atout | Limite pour pAIllasse |
|---|---|---|---|
| W3C PROV | Qui/quoi a produit quoi ? | Provenance interopérable, dérivation, agents | Ne définit pas tout le workflow métier |
| TLA+ / TLC | Quelles transitions et quels comportements sont possibles ? | Vérification de sécurité, concurrence, vivacité | Model checking borné et espace d'états à maîtriser |
| Alloy | Quelles structures relationnelles sont cohérentes ? | Contre-exemples sur cardinalités et relations | Ne remplace pas l'analyse des transitions temporelles |
| Z | Quels états et opérations satisfont les pré/postconditions ? | Spécification abstraite rigoureuse | Outils et intégration plus exigeants pour notre stack |
| AEL / workflows | Comment relier expérience abstraite et exécution ? | Pont entre intention, workflow et exécution | Formalisme orienté workflow scientifique |
| MLflow | Comment tracer paramètres, runs, datasets et artefacts ? | Modèle opérationnel éprouvé | Pas une preuve de correction des transitions |

## 7. Modèle retenu pour pAIllasse

### Objets logiques et révisions immuables

- `Experience` : conteneur de recherche et de questions ; elle n'est pas une version de configuration.
- `Configuration` : identité logique d'une méthode/variante ; ses révisions sont immuables et concurrentes.
- `Dataset` : identité logique d'un ensemble de données ; ses révisions sont des manifestes immuables.
- `ExperimentProtocol` : identité logique d'un protocole ; ses révisions fixent les conditions et le plan.
- `Run` : exécution singulière et historisée ; elle référence les révisions exactes utilisées.
- `Evaluation` : jugement/annotation portant sur un ou plusieurs résultats ; séparé du run.
- `WorkSession` : espace d'activité humaine ; peut produire une révision de dataset, une proposition de configuration ou un protocole.
- `ProvenanceRecord` : relations d'utilisation, de génération, de dérivation et de responsabilité.

Une révision publiée ou utilisée par un run est immuable. Modifier une configuration crée une nouvelle révision, sans réécrire les anciennes. Plusieurs configurations restent actives en parallèle.

### Transitions de premier niveau

- créer une expérience ;
- créer une configuration et sa première révision ;
- dériver une nouvelle révision de configuration depuis une révision existante ;
- créer un dataset et figer un manifeste ;
- dériver un dataset depuis un autre dataset ou une WorkSession ;
- créer/réviser un protocole qui référence des révisions explicites ;
- planifier un run à partir d'un protocole ;
- démarrer, terminer, échouer ou annuler un run selon son état ;
- rejouer un run en créant un nouvel identifiant de run, avec les mêmes entrées ou une configuration explicitement substituée ;
- évaluer un run sans modifier celui-ci.

### Invariants prioritaires

1. Les identifiants sont uniques dans leur portée.
2. Toute référence d'un run pointe vers des révisions existantes.
3. Les révisions sont immuables après création.
4. Un run capture les révisions et paramètres effectifs au moment de sa planification.
5. Modifier une configuration ne modifie aucun run passé ou planifié.
6. Rejouer crée un nouveau run ; cela ne réinitialise ni ne remplace un run existant.
7. Plusieurs runs peuvent utiliser simultanément les mêmes révisions de dataset et de configuration.
8. Une transition de run ne peut partir que d'un état autorisé.
9. Les résultats et évaluations ne sont pas confondus.
10. Une dérivation de dataset garde la filiation de ses sources.
11. Les opérations répétées avec la même clé d'idempotence ne créent pas de doublons.
12. Une erreur de validation ne produit aucun état partiellement modifié.

## 8. Limites et garanties

Le modèle vérifie la cohérence des références, l'immuabilité, les transitions et la provenance déclarée. Il ne peut pas garantir qu'un fournisseur LLM distant renverra le même résultat à chaque appel. La reproductibilité doit donc être qualifiée : mêmes entrées et mêmes paramètres déclarés, reconstitution partielle, ou rejeu avec réponses d'outils enregistrées. Les secrets ne font jamais partie des snapshots.

Une validation réussie du modèle borné n'est pas une certification générale de l'application. Elle est une preuve sur les propriétés, les hypothèses et le domaine de valeurs explicitement modélisés. Les tests d'intégration doivent ensuite vérifier que le code applicatif utilise réellement ces transitions.
