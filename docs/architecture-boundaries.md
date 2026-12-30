# Frontières entre pAIllasse et les produits

Statut : architecture de référence. Les contrats décrits ici guident les développements ; ils ne signifient pas que toutes les capacités sont déjà livrées.

## Objectif

pAIllasse est le socle PWA générique du Laboratoire IA du Réseau Intelligence de la Complexité. Les produits spécialisés utilisent les capacités de pAIllasse par configuration et interfaces publiques.

La dépendance va toujours du produit vers le socle. pAIllasse ne connaît pas la méthode, le vocabulaire métier ni les référentiels d'un produit.

## Répartition des responsabilités

| Capacité | pAIllasse | Produit spécialisé |
|---|---|---|
| PWA | Cycle de vie, installation, cache, hors ligne, mises à jour | Ressources éditoriales |
| Identité et confiance | Identités racines et appareils, cryptographie, vérification, attestations, politique de confiance, récupération | Aucune plomberie d'identité |
| Authentification et accès | Invitations, authentification, autorisation, permissions, grants, révocations et application aux ressources | Déclaration des besoins métier, sans décider ni appliquer les droits techniques |
| Découverte et réseau | NOSTR, signalisation, transport, WebRTC, synchronisation, présence | Aucun transport ni protocole d'accès |
| Interface | Shell, navigation générique, composants et accessibilité | Contenu des vues et parcours métier |
| Inférence | Adaptateurs, découverte, catalogue, configuration, routage | Profils et objectifs d'expérimentation |
| LLM | Contrat générique et adaptateurs fournisseurs | Prompts système et instructions métier |
| Transcription | Contrat générique et adaptateurs fournisseurs | Langues et formats par défaut |
| Scoring | Exécution, routage, validation et comparaison génériques | Critères, dimensions, consignes, seuils et interprétation |
| Expérimentation | Branches, variantes, instantanés, exécutions, comparaisons et provenance | Scénarios et critères métier |
| Workflows | Modèle, validation, moteur et éditeur génériques | Workflow métier |
| Documents | Édition, versions, commentaires, annotations et pièces jointes | Référentiels et guides métier |
| Persistance | Stockage, isolation par produit/projet, import/export et migrations techniques | Données métier déclaratives |
| Extensions | Interfaces et registre de capacités autorisées | Déclaration des extensions utilisées |

## Principes de conception

### 1. Le socle ne connaît aucun domaine produit

Le code pAIllasse ne contient aucune règle métier propre à un produit, aucun référentiel spécialisé, aucun statut métier ni aucun outil agentique spécifique.

### 2. Le produit configure, le socle exécute

Le produit déclare ses ressources, prompts, critères, workflows et objectifs. Les capacités exécutables sont fournies par pAIllasse ou par des extensions explicitement approuvées et versionnées.

### 3. Identité, confiance et autorisation sont des capacités du socle

pAIllasse possède les identités cryptographiques, les identités d'appareils, les méthodes de vérification, les attestations, les politiques de confiance, les invitations, les autorisations et leur application aux ressources. Ces responsabilités ne sont pas déléguées au produit spécialisé.

Un produit peut exprimer le contexte fonctionnel d'une ressource, mais le contrôle d'accès technique reste une responsabilité du socle. Une invitation, une clé NOSTR ou un identifiant de session ne constitue jamais une autorisation.

### 4. Le scoring sépare exécution et méthode

Le socle exécute une tâche générique de scoring et conserve sa provenance. Le produit définit ses critères et leur interprétation. Chaque produit déclare ses propres critères ; un autre produit peut déclarer un ensemble différent.

### 5. Données isolées et portables

Toute donnée persistée est rattachée à un identifiant de produit et, lorsqu'elle est liée à un projet, à un identifiant de projet. Les formats d'export sont versionnés. Les migrations sont explicites, testées, idempotentes et non destructives.

## Architecture logique cible

```text
pAIllasse
├── Shell PWA et configuration produit
├── Capacités génériques
│   ├── Identité, appareils, confiance et autorisation
│   ├── Découverte NOSTR, transport et synchronisation
│   ├── Inférence, expérimentation et workflows
│   ├── Documents et annotations
│   └── Stockage, import et export
└── Produits chargés par configuration
    └── Produit spécialisé
        ├── Méthode maïeutique
        ├── Prompts et référentiel
        ├── Cinq dimensions de scoring
        └── Parcours et règles métier du produit
```

Le produit dépend des interfaces publiques de pAIllasse. Les modules internes du socle ne dépendent pas du produit.
