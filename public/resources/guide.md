# Guide du laboratoire pAIllasse

pAIllasse est un socle expérimental configurable. Un produit déclare ses prompts, documents, tâches d'inférence, profils de scoring et workflows dans son manifeste `product.json`.

## Expérimenter

- Configurez un fournisseur direct ou une Gateway dans l'espace Moteurs.
- Découvrez les modèles disponibles et choisissez un modèle pour chaque tâche.
- Enregistrez les prompts et leurs variantes dans des profils indépendants.
- Comparez deux profils pour examiner précisément leurs différences.

## Préserver les données

Les clés API sont chiffrées dans le coffre local. Les configurations et variantes sont isolées par identifiant de produit dans IndexedDB. Les documents fournis par le produit restent immuables : les modifications personnelles sont enregistrées comme variantes locales.

Le socle ne migre aucune base historique automatiquement. Un produit peut déclarer une source historique ; son dépôt doit fournir l'adaptateur de migration correspondant.

## Collaborer

La collaboration temps réel et la fédération font partie du périmètre cible du socle. Leur transport et leur interface ne sont pas encore activés dans cette première tranche.
