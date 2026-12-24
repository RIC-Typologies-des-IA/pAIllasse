# pAIllasse

**pAIllasse** est le socle PWA expérimental et collaboratif du Laboratoire IA du Réseau Intelligence de la Complexité (RIC).

Le projet fournit une application générique pour composer, configurer et comparer des moteurs d'inférence, conduire des expérimentations et travailler à plusieurs. Il ne contient pas la méthode métier d'une expérimentation particulière : celle-ci est apportée par une configuration de produit.

Le logo et l'identité institutionnelle du RIC appartiennent au socle pAIllasse. Les titres, textes, prompts, méthodes, workflows métier et profils de scoring propres à une expérimentation sont déclarés dans sa configuration.

## Périmètre cible du socle

- Progressive Web App, interface commune, identité RIC et fonctionnement hors ligne.
- Découverte, configuration et routage des moteurs d'inférence (LLM, transcription, scoring et capacités futures).
- Harnais d'expérimentation : variantes, branches, exécutions, comparaisons et traçabilité.
- Collaboration temps réel, présence, invitations, découverte et contrôle technique des accès.
- Édition de prompts, documents, workflows et annotations génériques.
- Contrat versionné de configuration des produits et points d'extension.

## Première tranche effectivement livrée

- Shell PWA configurable, avec bibliothèque de documents produit et variantes locales non destructives, bibliothèque de prompts, profils et comparaison de variantes.
- Adaptateurs d'inférence LLM et transcription, moteur de workflows et primitives d'expérimentation.
- Ancres de commentaires et opérations textuelles avec contrôle de version.
- Prototype de documents Yjs persistés localement et synchronisés par `RTCDataChannel` ; rendez-vous Nostr éphémère et chiffré, sans activation produit tant que l'identité, les invitations et les grants ne sont pas finalisés.
- Stockage IndexedDB namespacé par produit et coffre de credentials AES-GCM.
- Validation de configuration, schéma JSON et précache des ressources produit.

Le prototype de transport collaboratif n'active pas encore `capabilities.collaboration` dans un produit : la découverte, les invitations, l'identité des participants, les autorisations et la présence ne sont pas encore livrées.

## Hors du socle

Les méthodes, référentiels, ontologies, prompts métier, dimensions de scoring et règles de validation propres à une expérimentation restent dans le dépôt qui définit ce produit.

## Architecture

- [Frontières d'architecture entre le socle et les produits](docs/architecture-boundaries.md)
- [Contrat de configuration produit](docs/product-configuration.md)
- [Schéma JSON de la configuration](schemas/product.schema.json)
- [Cartographie de l'extraction de la collaboration](docs/collaboration-extraction.md)
- [Cartographie de l'extraction de la PWA Assistant-ICARE](docs/browser-extraction-map.md)
- [Stockage local et reprise non destructive des données](docs/storage-model.md)
- [Configuration des moteurs d'inférence et scoring générique](docs/inference-configuration.md)
- [Prototype du runtime de collaboration](docs/collaboration-runtime.md)
- [ADR 0002 — Rendez-vous Nostr et transport WebRTC](docs/adr/0002-nostr-rendezvous-webrtc.md)

L'extraction depuis Assistant-ICARE se fait par responsabilités et contrats, pas par copie globale de son répertoire PWA.

Aucune donnée utilisateur n'est migrée ou supprimée automatiquement par pAIllasse. Le runtime fournit une façade de lecture seule pour les bases existantes et des primitives génériques de chiffrement ; chaque dépôt produit doit conserver son propre adaptateur de migration. L'adaptateur historique ICARE reste à construire dans Assistant-ICARE.

## Développement

Prérequis : Node.js 22 ou supérieur.

```sh
npm install
npm test
npm run build
npx playwright install chromium
npm run smoke:pwa
```

La construction assemble le shell PWA et le fichier `public/product.json` dans `dist/`. Les ressources produit référencées sont vérifiées avant la construction. Le répertoire `dist/` est l'artefact à publier.

La CI exécute les tests unitaires, vérifie la syntaxe JavaScript, construit la PWA et lance un smoke test Chromium couvrant l'édition de prompts, les profils, la persistance IndexedDB et le rechargement hors ligne. Le dépôt utilise des objets Git SHA-256 ; le workflow configure ce format avant le checkout.
