# Frontières d'architecture entre pAIllasse et les produits

Statut : décision de conception validée le 24 décembre 2026. Le présent document fixe les responsabilités et le mode d'assemblage ; il ne prétend pas que les capacités décrites sont déjà implémentées.

## 1. Intention

pAIllasse est le socle PWA générique du Laboratoire IA du RIC. Un produit expérimental est obtenu en assemblant une version identifiée de pAIllasse avec un manifeste de configuration et ses ressources métier.

Assistant ICARE est le premier produit de cette famille. Il ne doit pas devenir une dépendance du socle : pAIllasse doit pouvoir être utilisé par un autre laboratoire sans connaître ICARE, ses dimensions ou sa méthode.

## 2. Décisions de responsabilité

| Capacité | pAIllasse (socle) | Produit (ex. Assistant ICARE) |
|---|---|---|
| PWA et shell graphique | Runtime, navigation commune, accessibilité, thème de base, cache hors ligne | Titres, textes, ordre/présence des espaces et accent visuel éventuel |
| Identité | Logo RIC et mention Laboratoire IA du RIC | Nom du produit et présentation de l'expérimentation |
| Inférence | Adaptateurs, découverte, catalogue, credentials, routage, appels et traces | Valeurs par défaut et profils de modèles conseillés |
| Types de tâches | Contrats génériques LLM, transcription, scoring et capacités futures | Paramètres et consignes métier de chaque tâche |
| Scoring | Exécution générique d'une tâche de scoring, sélection/routage du moteur, normalisation des résultats | Dimensions I-C-A-R-E, rubriques, questions, seuils et interprétation |
| Expérimentation | Branches, variantes, snapshots, runs, comparaisons, provenance | Expériences et jeux de paramètres propres au produit |
| Prompts et documents | Éditeur, bibliothèque, versions, commentaires et annotations génériques | Prompts système et documents de méthode propres au produit |
| Workflows | Modèle d'exécution, éditeur et types de nœuds génériques | Workflow métier et règles de l'expérimentation |
| Collaboration | Présence, sessions, invitations, découverte, transport, réplication, contrôle technique des accès | Rôles métier, règles de gouvernance et politiques de contribution |
| Persistance | Abstraction de stockage, versionnement, export/import et adaptateurs historiques | Données métier et migrations propres au produit |
| Sécurité | Frontières de confiance, validation des entrées, primitives d'autorisation et sécurité du transport | Déclaration des rôles et politiques d'accès métier |
| Tests | Tests du runtime, des adaptateurs et des contrats génériques | Tests de conformité de la configuration et des comportements métier |

### Règle de dépendance

Les dépendances pointent vers les contrats du socle. Le code de pAIllasse ne contient ni import, ni branche conditionnelle, ni vocabulaire métier propre à ICARE. Un produit ne modifie pas le cœur par surcharge implicite : il utilise les points d'extension déclarés.

Le mécanisme technique d'accès à un projet est générique ; le sens des rôles et les décisions de gouvernance restent configurables par produit. Une invitation ou un identifiant de projet ne constitue jamais, à lui seul, une autorisation.

## 3. Scoring : frontière explicite

Le cœur expose une tâche générique, par exemple :

`ScoringTask = { taskId, input, profile, engineRoute }`

Le résultat est un ensemble de valeurs typées et de métadonnées de provenance. Le cœur ne connaît pas les lettres I, C, A, R, E et ne suppose pas qu'un score soit une probabilité sur cinq dimensions.

Assistant ICARE déclare un profil de scoring qui associe :
- l'identifiant de tâche ;
- les cinq dimensions et leurs descriptions ;
- les consignes/questions de chaque dimension ;
- le format et les bornes attendus ;
- les règles d'interprétation et de présentation.

Un autre produit peut déclarer une tâche binaire, une classification multi-étiquette ou une évaluation selon une autre grille sans modifier pAIllasse.

## 4. Assemblage du produit

Deux stratégies ont été considérées :

1. **Chargement d'une configuration distante à l'exécution.** Avantage : changer de produit sans reconstruire l'application. Inconvénients : dépendance CORS entre origines, disponibilité du serveur de configuration, incohérences possibles entre configuration et code, et complexité du cache/service worker hors ligne.
2. **Assemblage déterministe à la construction.** Le dépôt du produit fournit un manifeste déclaratif et ses ressources ; le workflow de publication récupère une version publiée et immuable de pAIllasse, valide le manifeste, puis construit l'artefact PWA complet. Avantages : une seule origine, cache hors ligne déterministe, versions reproductibles, séparation nette des dépôts. Inconvénient : une modification de configuration déclenche une nouvelle construction de l'artefact produit.

Décision : retenir l'assemblage à la construction pour la première version. pAIllasse publie son runtime versionné ; Assistant ICARE conserve son manifeste et ses ressources et consomme une version explicitement épinglée du runtime. La PWA produite pour ICARE est servie depuis l'origine de déploiement d'ICARE, sans chargement dynamique cross-origin de son manifeste.

Ce choix n'empêche pas un futur sélecteur de produits ni un chargement distant contrôlé, mais ceux-ci ne font pas partie du premier contrat.

## 5. Données et compatibilité

La priorité est la propreté du modèle pAIllasse. La compatibilité avec les données historiques est recherchée lorsqu'elle reste explicite, testable et raisonnable ; elle ne doit pas imposer des abstractions permanentes au nouveau modèle.

Principes :
- ne jamais supprimer ou réinitialiser automatiquement une base existante ;
- ne pas réutiliser un identifiant de base entre produits sans déclaration explicite ;
- distinguer l'identité durable d'un projet de son URL d'invitation ou de rendez-vous ;
- inventorier les objets, clés, index, versions et formats effectivement persistés avant de définir le nouvel espace de stockage ;
- privilégier un importateur idempotent, non destructif et rapportant les éléments ignorés ou en conflit ;
- conserver la source historique jusqu'à validation de l'import et de la sauvegarde ;
- ne jamais prétendre qu'un import est complet sans comparer les nombres d'objets et tester des parcours représentatifs.

Le stockage historique du navigateur ICARE utilise actuellement IndexedDB `icare-browser` (version 1) avec les magasins `projects`, `turns` et `settings`. Ce constat est une première observation, pas encore un inventaire exhaustif des données : les clés de settings, les documents, les expériences, les pièces jointes et les données de laboratoire doivent être cartographiés avant migration.

## 6. Collaboration et identité durable

Les responsabilités techniques de collaboration sont dans pAIllasse : découverte, signalisation, établissement de session, présence, transport, réplication et reprise après déconnexion. Les protocoles sont indépendants du produit et n'imposent ni Discord ni un fournisseur d'identité particulier.

Le produit déclare sa politique : rôles, qui peut inviter, demander l'accès, approuver, révoquer ou publier. Les contrôles sont appliqués côté autorité et aux frontières de confiance ; l'interface seule ne constitue pas un contrôle d'accès.

L'identité stable du projet est indépendante des liens renouvelables de rendez-vous. La connaissance d'un identifiant ou d'un lien n'accorde aucun droit.

## 7. Extraction depuis Assistant-ICARE

L'extraction sera faite par tranches, pas par copie du répertoire `browser/` :
1. Définir les contrats du produit et les tests de validation.
2. Créer le shell PWA et le mécanisme de configuration dans pAIllasse.
3. Extraire les modules génériques en supprimant leurs dépendances au domaine ICARE.
4. Déplacer/adapter les adaptateurs d'inférence et le harnais d'expérimentation.
5. Intégrer les mécanismes de collaboration en séparant transport, identité, ACL technique et gouvernance métier.
6. Déclarer le produit Assistant ICARE dans son dépôt et reconstruire sa PWA depuis une version épinglée de pAIllasse.
7. Comparer les fonctionnalités et les données, tester les imports et le fonctionnement hors ligne.
8. Ne retirer l'ancienne PWA qu'après validation explicite de la nouvelle chaîne.

Les prompts historiques, le référentiel, les ontologies, les modèles formels et les méthodes ICARE restent dans Assistant-ICARE. Nix et les parcours historiques non-PWA restent également dans ce dépôt.

## 8. Critères d'acceptation de la séparation

- pAIllasse peut être construit et exécuté sans cloner ni installer Assistant-ICARE.
- Un produit de démonstration non-ICARE peut utiliser le scoring sans déclarer I/C/A/R/E.
- Les règles de collaboration du runtime ne contiennent aucune hypothèse sur les rôles métier ICARE.
- Le logo RIC et la mention Laboratoire IA sont fournis par le shell commun.
- Le produit ICARE apporte ses contenus et profils par configuration.
- Les tests du socle et ceux du produit sont exécutés séparément puis ensemble.
- Une ancienne base ICARE n'est ni écrasée ni effacée par la nouvelle application.
- La PWA assemblée fonctionne en mode hors ligne après son premier chargement et son service worker ne mélange pas les caches de produits.
