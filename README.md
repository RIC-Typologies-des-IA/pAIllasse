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

## Architecture et état du projet

Le dépôt démarre volontairement sur un socle propre. L'extraction depuis Assistant-ICARE se fera par responsabilités et contrats, pas par copie globale de son répertoire PWA.

Lire [les frontières entre le socle et les produits](docs/architecture-boundaries.md), le [contrat de configuration produit](docs/product-configuration.md), le [contrat d'inférence générique](docs/inference-contract.md), le [contrat d'expérimentation et de workflow](docs/experiment-workflow-contract.md), le [contrat d'espace de travail, de prompts et d'annotations](docs/workspace-contract.md), le [contrat de stockage](docs/storage-contract.md) et la [stratégie de reprise des données ICARE](docs/data-migration.md).

Les données historiques sont copiées vers le stockage pAIllasse sans modifier ni supprimer la base source. La reprise ICARE est déclenchée uniquement pour le produit ICARE ; l'import de sauvegardes inter-origines reste à implémenter.

## Développement

Depuis le répertoire `browser`, exécuter `npm install`, puis `npm run build` pour produire le bundle PWA `app.bundle.js`. En développement, `npm run build:watch` reconstruit le bundle à chaque modification.

Le socle est une PWA statique, conçue pour être déployable sans serveur applicatif obligatoire. Les capacités collaboratives et les adaptateurs réseau peuvent utiliser des services externes, mais leurs contrats restent indépendants du produit métier.

Le shell PWA, le chargeur de configuration, le stockage produit et les contrats d'inférence sont dans `browser/`. Voir le [guide du client navigateur](browser/README.md). Après `npm install`, les tests se lancent depuis `browser/` avec `npm test` et `npm run check`.
