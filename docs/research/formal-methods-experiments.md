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

**Apport retenu** : exprimer l'immuabilité des révisions et des runs, la validité des références, la séparation entre modifications de configuration et exécutions existantes, les transitions de cycle de vie d'un run et l'indépendance des replays parallèles. Une spécification TLA+ est conservée près du code ; la CI télécharge les outils TLA+ 1.8.0 depuis la distribution officielle, vérifie l'empreinte publiée, exécute SANY puis TLC sur une instance bornée.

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

## 5. Provenance des workflows exploratoires : VisTrails

Les travaux de VisTrails sont particulièrement proches du problème des configurations concurrentes. Le système est conçu pour des explorations où les workflows évoluent en permanence pendant que les chercheurs formulent et testent des hypothèses. Il représente l'évolution par un arbre de versions (*vistrail*) : chaque nœud décrit une version du workflow et les arêtes les transformations entre versions. Les résultats restent associés à la version et à l'exécution qui les ont produits.

Le papier de Scheidegger et al. distingue trois couches de provenance :
1. évolution du workflow (relations entre ses versions) ;
2. définition d'un workflow donné ;
3. exécution concrète et informations d'exécution.

VisTrails permet aussi de comparer visuellement les résultats de plusieurs workflows et de parcourir les paramètres explorés. Cette distinction confirme qu'une évolution méthodologique ne doit pas écraser les précédentes et qu'une exécution doit être rattachée à une définition précise. Le modèle pAIllasse reprend cette séparation conceptuelle, mais conserve les identités de configuration et les révisions comme objets explicites plutôt que de reprendre le modèle interne de VisTrails.

**Apport retenu** : conserver simultanément les révisions sœurs, relier chaque exécution à une révision précise, séparer l'historique de conception de l'historique d'exécution, et permettre les comparaisons de résultats sans fusionner les variantes.

Références :
- Scheidegger, Koop, Santos, Vo, Callahan, Freire & Silva, *Tackling the Provenance Challenge One Layer at a Time*, Concurrency and Computation: Practice and Experience, 2007, DOI : https://doi.org/10.1002/cpe.1237
- Freire et al., *Managing Rapidly-Evolving Scientific Workflows*, IPAW 2006 : https://publications.sci.utah.edu/publications/freire06/ipaw2006.pdf

## 6. Objets de recherche exécutables et archivage : Whole Tale et RO-Crate

### Whole Tale

Whole Tale formalise le *Tale* comme un objet de recherche exécutable qui rassemble les données, le code, l'environnement de calcul, la configuration, le récit scientifique et la provenance nécessaires pour comprendre et réexécuter un résultat. Le projet distingue notamment versions sauvegardées et exécutions enregistrées, et permet de publier un objet dans un dépôt externe avec un identifiant persistant.

**Apport retenu** : l'archive pAIllasse doit réunir les révisions de configuration, protocole et dataset, l'environnement effectif, les artefacts et les traces nécessaires à une reconstitution. L'environnement exact doit être décrit, sans promettre que l'appel distant à un fournisseur LLM sera déterministe. Whole Tale est une référence de paquet reproductible, pas un modèle à adopter pour le runtime navigateur.

Références :
- Chard et al., *Computing environments for reproducibility: Capturing the “Whole Tale”*, Future Generation Computer Systems, 2019, DOI : https://doi.org/10.1016/j.future.2017.12.029
- Chard et al., *Toward Enabling Reproducibility for Data-Intensive Research using the Whole Tale Platform*, 2020 : https://arxiv.org/abs/2005.06087
- Documentation Whole Tale, structure d'un Tale : https://wholetale.readthedocs.io/en/stable/users_guide/tale_structure.html

### RO-Crate

RO-Crate est un format de description et d'empaquetage léger fondé sur JSON-LD et Schema.org. Il rassemble des fichiers, données, logiciels, publications, méthodes, identifiants, relations, annotations et informations de provenance dans un paquet lisible par les humains et les machines.

**Apport retenu** : utiliser RO-Crate comme format d'export/archivage possible pour un dossier d'expérience complet. Le modèle relationnel interne et les transitions pAIllasse restent l'autorité pendant le travail ; RO-Crate devient une représentation portable au moment de l'export, sans remplacer le stockage opérationnel ni les règles de validation.

Référence :
- Soiland-Reyes et al., *Packaging research artefacts with RO-Crate*, Data Science, 5(2), 97–138, 2022, DOI : https://doi.org/10.3233/DS-210053

## 7. Suivi opérationnel d'expériences : MLflow

MLflow distingue les expériences, les runs, les paramètres, les métriques et les artefacts. Son suivi de datasets associe aux entrées un nom, une empreinte, un schéma, un profil et une source. Ces concepts fournissent un retour d'expérience industriel utile, mais MLflow est un système de tracking et non une spécification formelle de toutes les transitions autorisées.

**Apport retenu** : conserver avec chaque run les références et empreintes des entrées, les paramètres effectifs, les métriques, les traces et les artefacts. Ne pas adopter MLflow comme dépendance d'exécution de la PWA.

Références :
- MLflow Tracking : https://mlflow.org/docs/latest/ml/tracking/
- MLflow Dataset Tracking : https://mlflow.org/docs/latest/ml/dataset/

## 8. Formal methods et certification : ce que les cadres industriels enseignent

Les référentiels de certification distinguent les méthodes formelles de la certification elle-même. DO-333 / ED-216 est un supplément aux référentiels DO-178C / ED-12C et DO-278A / ED-109A : il adapte des objectifs, activités et éléments de cycle de vie lorsque des méthodes formelles sont utilisées. Ce supplément n'est pas autonome et ne confère pas, à lui seul, une certification au logiciel.

Les études de cas financées par la NASA pour DO-333 illustrent trois familles d'analyse : preuve de théorèmes, model checking et analyse abstraite. Elles montrent comment ces techniques peuvent produire des éléments de preuve pour certains objectifs de vérification ; les auteurs précisent que les études ne constituent pas une certification complète.

Le NASA Systems Engineering Handbook distingue :
- **Vérification** : démontrer la conformité du produit à ses exigences spécifiées ;
- **Validation** : démontrer que le produit répond à l'usage attendu dans son environnement prévu.

Cette distinction est essentielle ici. Le model checking peut établir que le moteur d'expérimentation ne permet pas une transition interdite dans le modèle borné. Il ne démontre pas qu'un protocole scientifique mesure correctement la qualité d'un prompt, ni que les conclusions expérimentales sont valides. Ces dernières relèvent de la conception du protocole, de la qualité des données, de la validation empirique et de l'évaluation humaine/statistique.

**Application à pAIllasse** :
1. spécifier et vérifier les invariants du moteur de données et de transitions ;
2. vérifier la conformité de l'implémentation à ce modèle par tests de raffinement/intégration ;
3. valider les protocoles et les méthodes expérimentales sur des jeux de données adaptés ;
4. conserver les éléments de preuve : version du modèle formel, outil/version, configuration de vérification, résultat TLC, contre-exemples éventuels, commit et artefacts de CI ;
5. ne pas présenter un test réussi ou un model checking borné comme une certification de l'application ou une preuve de validité scientifique.

La qualification d'un outil de vérification est une question distincte. Dans les domaines soumis à des référentiels de certification, l'usage d'un outil pour remplacer une activité de vérification peut exiger une justification ou une qualification adaptée à son usage. Pour pAIllasse, l'objectif immédiat est la traçabilité et la reproductibilité de la vérification, pas une revendication de certification réglementaire.

Références :
- RTCA, *DO-333: Formal Methods Supplement to DO-178C and DO-278A* : https://my.rtca.org/productdetails?id=a1B36000001IcffEAC
- Cofer & Miller, *Formal Methods Case Studies for DO-333*, NASA/CR-2014-218244 (2014) : https://ntrs.nasa.gov/citations/20140004055
- NASA, *Systems Engineering Handbook*, distinction verification/validation : https://www.nasa.gov/wp-content/uploads/2018/09/nasa_systems_engineering_handbook_0.pdf

## 9. Comparaison des approches

| Approche | Question traitée | Atout | Limite pour pAIllasse |
|---|---|---|---|
| W3C PROV | Qui/quoi a produit quoi ? | Provenance interopérable, dérivation, agents | Ne définit pas tout le workflow métier |
| TLA+ / TLC | Quelles transitions et quels comportements sont possibles ? | Vérification de sécurité, concurrence, vivacité | Model checking borné et espace d'états à maîtriser |
| Alloy | Quelles structures relationnelles sont cohérentes ? | Contre-exemples sur cardinalités et relations | Ne remplace pas l'analyse des transitions temporelles |
| Z | Quels états et opérations satisfont les pré/postconditions ? | Spécification abstraite rigoureuse | Outils et intégration plus exigeants pour notre stack |
| AEL / workflows | Comment relier expérience abstraite et exécution ? | Pont entre intention, workflow et exécution | Formalisme orienté workflow scientifique |
| VisTrails | Comment conserver et comparer des explorations successives ? | Arbre de versions, provenance en couches, comparaison des résultats | Modèle historique de workflows, non repris tel quel |
| Whole Tale | Comment empaqueter un résultat réexécutable ? | Données, code, environnement, provenance et récit dans un objet | Plus orienté environnement de calcul qu'une PWA |
| RO-Crate | Comment distribuer un objet de recherche portable ? | Métadonnées JSON-LD, relations, identifiants et provenance | Format d'export, pas moteur transactionnel |
| MLflow | Comment tracer paramètres, runs, datasets et artefacts ? | Modèle opérationnel éprouvé | Pas une preuve de correction des transitions |

## 10. Modèle retenu pour pAIllasse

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

## 11. Limites et garanties

Le modèle vérifie la cohérence des références, l'immuabilité, les transitions et la provenance déclarée. Il ne peut pas garantir qu'un fournisseur LLM distant renverra le même résultat à chaque appel. La reproductibilité doit donc être qualifiée : mêmes entrées et mêmes paramètres déclarés, reconstitution partielle, ou rejeu avec réponses d'outils enregistrées. Les secrets ne font jamais partie des snapshots.

Une validation réussie du modèle borné n'est pas une certification générale de l'application. Elle est une preuve sur les propriétés, les hypothèses et le domaine de valeurs explicitement modélisés. Les tests d'intégration doivent ensuite vérifier que le code applicatif utilise réellement ces transitions.
