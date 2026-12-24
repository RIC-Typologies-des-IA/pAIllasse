# pAIllasse

**pAIllasse** est le socle PWA expérimental et collaboratif du Laboratoire IA du Réseau Intelligence de la Complexité (RIC).

Le projet fournit une application générique pour composer, configurer et comparer des moteurs d'inférence, conduire des expérimentations et travailler à plusieurs. Il ne contient pas la méthode métier d'une expérimentation particulière : celle-ci est apportée par une configuration de produit.

Le logo et l'identité institutionnelle du RIC appartiennent au socle pAIllasse. Les titres, textes, prompts, méthodes, workflows métier et profils de scoring propres à une expérimentation sont déclarés dans sa configuration.

## Responsabilités du socle

- Progressive Web App, interface commune, identité RIC et fonctionnement hors ligne.
- Découverte, configuration et routage des moteurs d'inférence (LLM, transcription, scoring et capacités futures).
- Harnais d'expérimentation : variantes, branches, exécutions, comparaisons et traçabilité.
- Collaboration temps réel, présence, invitations, découverte et contrôle technique des accès.
- Édition de prompts, documents, workflows et annotations génériques.
- Contrat versionné de configuration des produits et points d'extension.

## Hors du socle

Les méthodes, référentiels, ontologies, prompts métier, dimensions de scoring et règles de validation propres à une expérimentation restent dans le dépôt qui définit ce produit.

## Architecture

- [Frontières d'architecture entre le socle et les produits](docs/architecture-boundaries.md)
- [Contrat de configuration produit](docs/product-configuration.md)
- [Schéma JSON de la configuration](schemas/product.schema.json)
- [Cartographie de l'extraction de la collaboration](docs/collaboration-extraction.md)
- [Cartographie de l'extraction de la PWA Assistant-ICARE](docs/browser-extraction-map.md)
- [Stockage local et reprise non destructive des données](docs/storage-model.md)

L'extraction depuis Assistant-ICARE se fait par responsabilités et contrats, pas par copie globale de son répertoire PWA.

Aucune donnée utilisateur n'est migrée ou supprimée par pAIllasse. Les formats historiques seront étudiés avant de définir les adaptateurs de reprise. La compatibilité avec les anciennes données sera explicite, testable et non destructive.

## Développement

Prérequis : Node.js 22 ou supérieur.

```sh
npm test
npm run build
```

La construction assemble le shell PWA et le fichier `public/product.json` dans `dist/`. Les ressources produit référencées sont vérifiées avant la construction. Le répertoire `dist/` est l'artefact à publier.

La CI exécute les tests, vérifie la syntaxe JavaScript et construit la PWA. Le dépôt utilise des objets Git SHA-256 ; le workflow configure ce format avant le checkout.
