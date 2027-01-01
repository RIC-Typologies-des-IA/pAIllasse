# Recherche — évolution et partage des harnais d'inférence

Date de recherche : 30 décembre 2026

## Synthèse

La recherche industrielle et académique ne fait pas apparaître un standard unique couvrant à la fois la composition d'un harnais d'inférence, son évolution, son partage entre propriétaires indépendants, ses dépendances privées, son exécution distribuée et sa provenance complète.

En revanche, plusieurs familles de systèmes apportent des mécanismes éprouvés et complémentaires :

1. les plateformes d'agents versionnent séparément la topologie d'un graphe et ses configurations d'exécution ;
2. les plateformes de workflow empaquettent des graphes et certaines dépendances transitives, avec des limites explicites sur les intégrations et secrets ;
3. les systèmes MLOps verrouillent les dépendances logicielles et relient artefacts, modèles, données et exécutions ;
4. les registres scientifiques valident automatiquement les métadonnées, les dépendances, les tests et la traçabilité avant publication ;
5. les modèles de provenance représentent les entités, activités, agents, dérivations et responsabilités sous forme de graphe.

La cible pAIllasse doit réunir ces dimensions sans confondre configuration déclarée, paquet partageable, droits sur les dépendances et résolution runtime.

## 1. Pratiques industrielles

### 1.1 LangGraph / LangSmith : graphe commun, assistants configurés et versionnés

La documentation LangSmith distingue la logique du graphe de ses configurations d'assistant. Un même graphe déployé peut servir plusieurs assistants qui varient par prompts, sélection de modèle et outils. Chaque modification d'assistant crée une version ; une version peut être promue ou réactivée. L'API d'update remplace la configuration entière, sans fusion implicite avec l'ancienne : le client doit fournir le payload complet.

Source : [LangSmith — Assistants](https://docs.langchain.com/langsmith/assistants).

**Apports pour pAIllasse :**
- distinguer la structure exécutable du graphe et ses paramètres/configurations ;
- autoriser plusieurs variantes de harnais construites sur une même architecture ;
- versionner les configurations et traiter activation/promotion comme un pointeur, non comme une mutation des anciennes versions ;
- rendre explicite la sémantique de remplacement complet lors d'une mise à jour.

**Limite :** ce modèle ne décrit pas à lui seul un partage de dépendances privées entre pairs autonomes, ni une fermeture complète de composants multi-propriétaires.

### 1.2 Dify : export/import de paquets et fermeture partielle de workflows

Dify permet d'exporter une application, un agent ou un workflow sous forme de paquet `.ifpkg`, puis de l'importer dans un autre espace ou une autre instance. Les exports de versions publiées peuvent être sélectionnés depuis l'historique. La documentation précise ce qui ne suit pas le paquet : intégrations installées, bases de connaissances liées, certains outils/API/MCP, credentials, journaux, annotations et versions historiques. Les secrets peuvent être omis ; s'ils sont inclus dans certains exports, ils sont écrits en clair dans le paquet.

Les notes de version Dify 1.19 indiquent que les workflows appelés comme Workflow Tools peuvent désormais être inclus dans le paquet à leurs versions liées, avec leurs dépendances transitives ; l'import réutilise les outils déjà présents ou recrée ceux qui manquent et remappe leurs références.

Sources :
- [Dify — Export and Import Apps](https://docs.dify.ai/en/cloud/use-dify/workspace/export-import-apps)
- [Dify — release notes](https://github.com/langgenius/dify/releases)

**Apports pour pAIllasse :**
- un paquet partageable doit annoncer précisément ce qu'il inclut et ce qu'il laisse à résoudre chez le destinataire ;
- les références à des outils/workflows doivent être liées à des versions, et leur fermeture transitive doit être traitée ;
- l'import peut réutiliser une dépendance déjà présente, mais seulement après validation de son identité/compatibilité ;
- les secrets et credentials doivent être séparés du paquet de configuration.

**Limites à éviter :**
- ne pas considérer une dépendance absente comme un détail d'installation si elle conditionne l'exécution ;
- ne pas exposer les valeurs secrètes par défaut ;
- ne pas assimiler l'export courant à un historique de versions partageable ;
- ne pas faire de remapping silencieux qui changerait la sémantique du harnais sans l'enregistrer.

### 1.3 MLflow : verrouillage des dépendances et lignée des artefacts

MLflow Model empaquette un modèle avec des métadonnées et les dépendances nécessaires. Son mécanisme de verrouillage peut figer les dépendances directes et transitives dans leurs versions exactes. Le Model Registry apporte versionnement, lignée depuis les runs, alias, métadonnées et annotations.

Sources :
- [MLflow — Managing Dependencies in MLflow Models](https://mlflow.org/docs/latest/ml/model/dependencies/)
- [MLflow — Model Registry](https://mlflow.org/docs/latest/registry/)

**Apports pour pAIllasse :**
- un identifiant de composant doit inclure une version immuable et une empreinte, pas seulement un nom ou un alias ;
- le manifeste doit contenir ou référencer un verrou de dépendances transitives ;
- la lignée doit relier le harnais, ses composants, les runs de validation et les résultats ;
- les alias tels que `production` ou `latest` sont des pointeurs opérationnels, jamais des identités suffisantes pour reproduire un run.

**Limite :** MLflow est centré sur les modèles et artefacts ML ; il ne formalise pas à lui seul les droits de partage, la délégation d'un moteur détenu par un pair, ou les permissions d'une ressource privée.

## 2. Travaux académiques et standards

### 2.1 Yevis : workflow registry avec validation automatique

Suetake et al. (GigaScience, 2023) présentent Yevis, un registre de workflows qui automatise la validation des métadonnées, les tests d'exécution, la conservation des ressources associées et la publication. Le protocole GA4GH Tool Registry Service (TRS) facilite l'interopérabilité des registres.

L'article distingue des critères de réutilisabilité :
- disponibilité du workflow, des dépendances et des ressources de test ;
- validité du langage, de sa version et de la syntaxe ;
- traçabilité des auteurs/mainteneurs, documentation, identifiant et version des métadonnées.

Il met également en évidence un arbitrage entre facilité de soumission et garantie de réutilisabilité : un registre qui n'exige rien facilite la diversité mais augmente les workflows non exécutables ; une communauté très stricte améliore la qualité mais peut exclure les workflows spécifiques.

Source : [Suetake et al., 2023 — Workflow sharing with automated metadata validation and test execution](https://doi.org/10.1093/gigascience/giad006).

**Apports pour pAIllasse :**
- une publication de harnais devrait passer par validation statique, validation de dépendances et tests d'exécution avant d'être présentée comme réutilisable ;
- la provenance des tests et les entrées de test doivent être publiées avec le manifeste ;
- il faut distinguer « publié », « validé », « exécutable dans cet environnement » et « certifié par une communauté » ;
- une validation automatisée n'implique pas que le harnais soit sûr pour toutes les données ou tous les contextes.

### 2.2 Versionnement des pipelines ML

Les travaux « Versioning for End-to-End Machine Learning Pipelines » (ACM, 2017) analysent les dépendances entre étapes et artefacts intermédiaires, le maintien de plusieurs versions de pipeline en parallèle, la réutilisation des dérivations, les changements de schéma et la coordination des mises à jour entre équipes.

Source : [ACM — Versioning for End-to-End Machine Learning Pipelines](https://doi.org/10.1145/3076246.3076248).

**Apports pour pAIllasse :**
- une modification d'étape peut invalider seulement une partie de la fermeture et de ses résultats dérivés ;
- les versions de harnais doivent pouvoir coexister plutôt que forcer une migration globale ;
- les changements de contrat/schéma doivent être explicites et distingués des changements de paramètres ;
- la réutilisation d'un résultat intermédiaire doit dépendre des versions de toutes ses entrées causales.

### 2.3 PROV-DM : modèle générique de provenance

Le W3C PROV-DM définit un modèle interopérable de provenance autour des entités, activités et agents, ainsi que des relations de génération, d'utilisation, de dérivation, d'association et de délégation. Il prévoit aussi des bundles permettant de décrire la provenance d'un ensemble de provenance.

Source : [W3C — PROV-DM](https://www.w3.org/TR/prov-dm/).

**Apports pour pAIllasse :**
- un harnais versionné et un manifeste sont des entités ;
- une validation, publication, installation ou exécution est une activité ;
- le créateur, validateur, propriétaire d'un moteur et pair exécutant sont des agents ;
- les relations de dérivation et de délégation permettent de distinguer origine du composant et responsabilité de son exécution ;
- la trace d'exécution doit être un graphe causal, pas seulement un log textuel.

### 2.4 Provenance end-to-end des pipelines ML

Schlegel et Sattler (Information Systems, 2025) observent que les systèmes d'artefacts ML existants peuvent fournir une provenance trop grossière, incomplète et difficile à interroger. Leur modèle compatible PROV vise à relier les activités Git/MLflow, les artefacts et leurs relations à travers le cycle de développement.

Source : [Schlegel & Sattler — Capturing end-to-end provenance for machine learning pipelines](https://doi.org/10.1016/j.is.2024.102495).

**Apport :** conserver une trace à granularité de sous-étape, qui relie versions exactes des composants, entrées, sorties, acteurs et décisions de routage. Un simple identifiant de run ou un journal de messages ne suffit pas.

## 3. Modèle conceptuel recommandé pour pAIllasse

Le vocabulaire doit rester compact et éviter de multiplier des entités redondantes.

| Élément | Rôle |
|---|---|
| `HarnessVersion` | Graphe exécutable immuable et canonique. |
| `ComponentRef` | Référence exacte à un moteur, prompt, outil, algorithme, schéma ou sous-workflow. |
| `DependencyEdge` | Relation causale/de dépendance entre composants. |
| `HarnessManifest` | Fermeture de dépendances et classification embarquée/externe d'un release. |
| `HarnessRelease` | Publication adressable d'une version et de son manifeste, avec droits d'utilisation. |
| `ValidationReport` | Résultats de validation statique, compatibilité, sécurité et tests, liés aux empreintes exactes. |
| `RunPin` | Références exactes figées au démarrage d'un run ; ne suit jamais les alias courants. |

### 3.1 Deux graphes différents, reliés mais non confondus

1. **Graphe de composition** : les étapes du harnais et leurs relations d'exécution (ordre, conditions, flux de données, appels).
2. **Graphe de dépendances** : les composants requis pour interpréter, valider et exécuter ce graphe (versions de moteurs, prompts, algorithmes, outils, schémas, adaptateurs, sous-workflows, environnements).

Une même dépendance peut être utilisée par plusieurs étapes. Un même composant peut être partagé par plusieurs harnais. La fermeture du graphe de dépendances ne doit donc pas être confondue avec la topologie d'exécution.

### 3.2 Partage en deux modes explicites

- **Autonome** : toutes les dépendances requises sont embarquées et redistribuables. Le destinataire acquiert une copie/version du manifeste et peut l'exécuter sous réserve de disposer d'un environnement compatible.
- **Fédéré** : certaines dépendances restent externes, détenues par des pairs ou espaces indépendants. Chaque référence externe doit être exacte et couverte par un grant indépendant, vérifié au dispatch.

Un release peut combiner les deux modes, mais chaque composant est classé explicitement. La perte d'accès à une dépendance externe bloque les nouveaux runs concernés ; elle ne réécrit pas le manifeste et ne modifie pas les runs déjà épinglés.

### 3.3 Évolution et compatibilité

Une modification du graphe, d'une liaison, d'un prompt, d'un algorithme, d'un contrat ou d'une dépendance exacte crée une nouvelle HarnessVersion. L'activation d'un release est un pointeur mutable distinct de la version. Les branches et releases historiques restent adressables.

Les changements doivent être classés au minimum :
- changement de contenu sans changement de contrat ;
- changement de paramètres ;
- changement de topologie/ordre/conditions ;
- changement de dépendance ou de version ;
- changement de schéma/contrat d'entrée-sortie ;
- changement de politique/droits ;
- changement de runtime ou de résolution de capacité.

La compatibilité n'est jamais déduite du seul numéro de version : elle est établie par des contrats, des tests et un rapport de validation associé aux empreintes concernées.

## 4. Décisions à retenir dans le modèle formel

1. Conserver séparément le graphe de composition et le graphe de dépendances.
2. Calculer une fermeture transitive, déterministe et vérifiable des dépendances.
3. Distinguer composants embarqués et références externes sous grant indépendant.
4. Revalider intégrité et autorisations au commit de publication, pas seulement à la préparation.
5. Conserver un manifeste immuable même si une dépendance externe devient indisponible ou révoquée.
6. Bloquer les nouveaux runs concernés sans substitution implicite ; préserver les pins et traces des runs en cours.
7. Attacher des tests, données de test, rapport de validation, auteur/mainteneur, licence et compatibilité au release.
8. Séparer identité/version, alias actif, permission d'utiliser, permission de modifier et permission de redistribuer.
9. Ne jamais empaqueter de credentials ; utiliser des références à des capacités/identités et un provisioning explicite côté destinataire.
10. Traiter toute réimportation comme une opération de dérivation ou de mise à jour explicite, jamais comme une fusion implicite.

## 5. Limites de la recherche

Cette synthèse compare des systèmes de workflow scientifique, MLOps et plateformes d'agents ; elle ne constitue pas une revue systématique exhaustive. Les capacités des produits évoluent rapidement et certaines fonctions dépendent des éditions ou versions. Les recommandations pAIllasse sont une synthèse de conception, pas une affirmation que les outils cités implémentent tous le même modèle.
