# Frontières entre pAIllasse et les produits

Statut : architecture de référence validée pour la première extraction. Les contrats décrits ici guident les développements. Ils ne signifient pas que les capacités sont déjà implémentées dans pAIllasse.

## Objectif

pAIllasse est une Progressive Web App générique du Laboratoire IA du Réseau Intelligence de la Complexité. Elle fournit un environnement pour configurer des moteurs d'inférence, conduire des expérimentations et collaborer.

Un produit spécialisé, tel qu'Assistant ICARE, est chargé par configuration. Le socle ne contient ni sa méthode, ni son vocabulaire métier, ni ses référentiels.

La dépendance doit toujours aller du produit vers le socle. pAIllasse ne doit jamais importer, nommer ou interpréter des concepts propres à ICARE.

## Répartition des responsabilités

| Capacité | pAIllasse | Produit spécialisé |
|---|---|---|
| PWA | Cycle de vie, installation, cache, fonctionnement hors ligne, mises à jour | Ressources et métadonnées propres au produit |
| Identité | Logo RIC, identité institutionnelle et mention du Lab IA | Titres, sous-titres, textes d'accueil et libellés métier |
| Interface | Shell, navigation générique, composants et accessibilité | Contenu des vues et parcours métier déclarés |
| Inférence | Adaptateurs, découverte, catalogue, configuration, routage et gestion des capacités | Profils par défaut, objectifs et paramètres propres à l'expérimentation |
| LLM | Contrat générique de génération et adaptateurs fournisseurs | Prompts système et instructions métier |
| Transcription | Contrat générique de transcription et adaptateurs fournisseurs | Langues, formats et options par défaut |
| Scoring | Contrat générique de scoring, exécution, routage et comparaison des résultats | Critères, dimensions, consignes, seuils et interprétation |
| Expérimentation | Branches, variantes, instantanés, exécutions, comparaisons et provenance | Scénarios, variables et critères d'évaluation métier |
| Workflows | Modèle, validation, moteur d'exécution et éditeur génériques | Workflow métier initial et règles de domaine |
| Collaboration | Présence, découverte, invitations, transport, réplication, journal, mécanismes techniques d'accès et contrôle des permissions | Rôles métier, gouvernance, règles d'acceptation et politiques propres au produit |
| Documents | Édition, versions, commentaires, annotations et pièces jointes génériques | Référentiels, guides et documents métier |
| Persistance | Abstraction de stockage, isolation par produit et projet, import/export et migrations techniques | Schémas métier et migrations de domaine déclarés |
| Extensions | Interfaces et registre de capacités autorisées | Déclaration des extensions utilisées et de leur configuration |
| Runtime Pi, NixOS, QEMU et intégration Discord | Hors périmètre du socle PWA | Runtime expérimental ICARE et ses intégrations restent dans Assistant ICARE |

## Principes de conception

### 1. Le socle ne connaît pas ICARE

Le code pAIllasse ne doit contenir aucune règle sur les cinq dimensions I, C, A, R et E. Il ne doit pas non plus connaître la maïeutique, le référentiel ICARE, ses statuts métier ou ses outils agentiques.

Les identifiants de critères de scoring sont fournis par le produit. Le moteur générique accepte une liste de critères quelconques et renvoie un résultat structuré par identifiant. Il ne suppose ni cinq critères, ni leur ordre, ni leur signification.

### 2. Le produit configure, le socle exécute

La configuration déclare l'identité éditoriale du produit, les ressources documentaires, les profils d'inférence, les workflows, les critères de scoring et les capacités activées.

Une configuration ne peut pas injecter du JavaScript arbitraire. Elle sélectionne des capacités enregistrées dans le socle ou des extensions explicitement autorisées et versionnées.

### 3. Les extensions exécutables restent exceptionnelles

La logique métier ordinaire appartient au descripteur et aux ressources du produit : prompts, critères, consignes, corpus, workflows déclaratifs et politiques configurables.

Une extension JavaScript n'est justifiée que lorsqu'un adaptateur impératif est nécessaire, par exemple pour lire un ancien format propriétaire, traduire un protocole externe ou appeler un outil métier non exprimable par le contrat déclaratif. Elle reste dans le dépôt du produit, est versionnée, testée et explicitement incluse dans un build approuvé. Le runtime expose un contrat d'extension versionné ; il ne charge jamais de code à partir d'une URL contenue dans le descripteur.

Une extension ne doit pas devenir un second runtime métier caché. Si plusieurs produits ont besoin de la même opération, son mécanisme générique doit être extrait dans pAIllasse.

### 3. La collaboration est indépendante du domaine

pAIllasse fournit les mécanismes techniques communs : identité de réplique, découverte, établissement de session, présence, invitations, autorisation technique, transport, synchronisation, journal et reprise après déconnexion.

Le produit fournit une politique déclarative qui associe les principaux, les rôles métier et les opérations autorisées. Le socle applique cette politique aux frontières de confiance. Il ne décide pas qu'un rôle nommé `owner` ou `member` doit exister dans tous les produits.

Un identifiant de projet ou un lien d'invitation ne constitue jamais, à lui seul, une autorisation.

### 4. Le scoring sépare exécution et méthode

Le socle sait exécuter une tâche de scoring auprès d'un fournisseur compatible, router cette tâche, valider la réponse et conserver sa provenance.

Le produit définit les critères, leurs consignes, leur échelle, leur éventuelle indépendance multilabel et leur interprétation. Assistant ICARE déclare ses cinq dimensions. Un autre produit peut déclarer un ensemble différent.

### 5. Identité graphique commune

Le logo du RIC et l'identité institutionnelle du Lab IA appartiennent au socle pAIllasse. Un produit peut définir ses titres, textes, libellés, descriptions et préférences visuelles compatibles avec le thème commun. Il ne remplace pas le logo institutionnel du RIC.

### 6. Données isolées et portables

Toute donnée persistée est rattachée à un identifiant de produit et, lorsqu'elle est liée à un projet, à un identifiant de projet.

Les formats d'export sont versionnés et indépendants de l'implémentation IndexedDB. Les migrations sont explicites, testées, idempotentes et non destructives. Une migration ne supprime pas sa source.

## Architecture logique cible

```text
PWA pAIllasse
├── Shell et cycle de vie PWA
├── Contrat de configuration produit
├── Capacités génériques
│   ├── Inférence
│   │   ├── LLM
│   │   ├── Transcription
│   │   └── Scoring
│   ├── Expérimentation
│   ├── Workflows
│   ├── Documents et annotations
│   ├── Collaboration et accès
│   └── Stockage, import et export
└── Produit chargé par configuration
    └── Assistant ICARE
        ├── Identité éditoriale
        ├── Méthode et prompts ICARE
        ├── Référentiel et ontologie
        ├── Cinq critères de scoring
        ├── Workflow ICARE
        └── Politique de rôles et règles métier
```

Le produit dépend des interfaces publiques de pAIllasse. Les modules internes du socle ne dépendent pas du produit.

## Chargement d'un produit

Le socle doit pouvoir démarrer avec son produit générique par défaut ou charger un descripteur produit externe.

Le descripteur est une donnée déclarative, validée contre un schéma versionné avant son utilisation. Il référence les ressources du produit par URL et empreinte de contenu. Le Service Worker doit pouvoir mettre en cache le descripteur et ses ressources afin de préserver le démarrage hors ligne après une première synchronisation.

Les ressources distantes ne sont pas exécutées comme du code. Les capacités exécutables sont fournies par pAIllasse ou par des extensions explicitement approuvées.

Le choix du mécanisme précis de distribution et de mise à jour des descripteurs sera figé avec le premier prototype de chargement, en vérifiant le comportement de GitHub Pages et du cache PWA.

## Décisions hors périmètre de cette première tranche

- Choix définitif de la bibliothèque CRDT.
- Déploiement d'un serveur central obligatoire.
- Fédération complète entre organisations.
- Politique universelle de gouvernance des projets.
- Compatibilité de tous les anciens formats sans analyse de leur usage réel.

Ces sujets seront traités séparément. La collaboration doit rester utilisable sans ICARE et sans serveur applicatif central obligatoire.

## Frontière avec le runtime Pi existant

Le répertoire `pi-runtime/` d'Assistant ICARE n'est pas déplacé en bloc. Il est lié au runtime Pi, à NixOS/QEMU, à Discord et au modèle sémantique ICARE. Les décisions d'infrastructure Nix et l'agent Pi restent donc dans Assistant ICARE.

Les primitives CRDT et certains mécanismes de réplication qui y sont expérimentés pourront servir de référence pour la collaboration générique pAIllasse, après audit de leurs dépendances et de leurs contrats. Cela ne signifie pas que le serveur SQLite, les routes ICARE ou les intégrations Discord deviennent des dépendances de la PWA.
