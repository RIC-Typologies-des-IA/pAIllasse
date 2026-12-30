# Contrat de configuration des produits

Statut : contrat v1 implémenté dans `browser/product.schema.json` et `browser/src/product-config.js`. Le descripteur est une donnée déclarative, validée avant son utilisation.

## Rôle

Un produit est un ensemble de données déclaratives chargé par la PWA pAIllasse. Il personnalise l'environnement sans embarquer une seconde application ni introduire une dépendance du socle vers le produit.

Les produits spécialisés sont les consommateurs de ce contrat. Le contrat reste générique : aucun identifiant, critère de scoring, rôle ou vocabulaire métier n'est réservé par pAIllasse.

## Structure v1

```json
{
  "schemaVersion": 1,
  "id": "org.example.product",
  "version": "0.1.0",
  "identity": {
    "title": "Nom du produit",
    "subtitle": "Sous-titre",
    "description": "Description",
    "locale": "fr-FR"
  },
  "presentation": {
    "workspaceTitle": "Espace de travail",
    "laboratoryTitle": "Laboratoire",
    "navigation": {
      "home": "Accueil",
      "prompts": "Prompts",
      "inference": "Moteurs",
      "documents": "Documents"
    },
    "principles": [
      { "title": "Principe", "description": "Description du principe." }
    ]
  },
  "content": {
    "welcome": "Texte d'accueil",
    "documents": [
      { "id": "reference", "title": "Référentiel", "url": "./resources/reference.md" }
    ]
  },
  "capabilities": {
    "inference": ["llm", "transcription", "scoring"],
    "experiments": false,
    "workflows": false,
    "collaboration": false,
    "annotations": false
  },
  "inference": {
    "profiles": [
      {
        "id": "local-llm",
        "task": "llm",
        "provider": "openai-compatible",
        "baseUrl": "http://127.0.0.1:11434/v1",
        "model": "model-id",
        "credentialRef": "local-llm-key"
      }
    ]
  },
  "scoring": {
    "mode": "multilabel",
    "criteria": [
      {
        "id": "criterion-a",
        "label": "Critère A",
        "instructions": "Consigne de scoring.",
        "valueType": "number",
        "scale": { "min": 0, "max": 4 }
      }
    ]
  },
  "prompts": {
    "defaultId": "system",
    "items": [
      {
        "id": "system",
        "name": "Prompt système",
        "kind": "builtin",
        "task": "llm",
        "resourceUrl": "./resources/prompts/system.md"
      }
    ]
  }
}
```

Les champs `workflow` et `collaboration` ne sont pas encore des contrats configurables. Ils peuvent être omis ; s'ils sont présents, ils doivent être vides. Les capacités correspondantes doivent rester désactivées tant que leur configuration et leur parcours d'exécution ne sont pas livrés.

## Règles du contrat

- `schemaVersion` versionne la structure du descripteur ; `version` versionne le produit.
- `id` est stable et indépendant du nom affiché. Il sert à isoler les données et ne doit pas être renommé sans stratégie explicite.
- `identity` contient l'identité éditoriale.
- `presentation` conserve les titres, libellés de navigation et principes du produit. Le contrat les valide ; leur rendu dans tous les composants du shell est progressif.
- `content.welcome` contient un texte d'accueil. `content.documents` déclare des ressources produit ; le build du produit peut les empaqueter et les précacher, mais le navigateur de référentiel dédié n'est pas encore livré.
- `capabilities` ne peut activer que des capacités présentes dans le registre du socle. Les booléens ne constituent pas une preuve de disponibilité : l'activation doit suivre des tests de bout en bout.
- `inference.profiles` configure les fournisseurs, tâches, endpoints, modèles et références vers les secrets locaux. Les secrets ne sont jamais stockés dans le descripteur.
- `scoring.criteria` définit des critères génériques identifiés par des clés stables. Aucun nom de dimension, nombre de critères ou ordre n'est réservé par pAIllasse.
- `prompts.items` déclare les prompts fournis par le produit. Les prompts référencés par `resourceUrl` sont chargés par le runtime ; les prompts personnels restent dans l'espace de travail.

## Sécurité et code exécutable

Le descripteur ne contient ni clé API, ni jeton de session, ni clé privée, ni code exécutable. Les secrets restent dans le coffre local ou dans le fournisseur de secrets de l'organisation.

Une extension produit est du code versionné dans le dépôt du produit et explicitement incluse dans un build approuvé. Elle n'est jamais chargée à partir d'une URL arbitraire ou d'un champ de `product.json`. Le contrat d'extension est versionné séparément.

`resolveProductResourceUrl` contrôle l'origine des ressources. Les chemins relatifs sont résolus depuis l'URL du descripteur. Le Service Worker doit précacher le descripteur et les ressources nécessaires au démarrage hors ligne.

## Compatibilité

Le chargeur accepte uniquement les versions de schéma qu'il prend en charge. Une évolution incompatible exige une nouvelle version explicite et une stratégie de compatibilité. Le socle ne réinterprète jamais silencieusement un ancien champ avec une autre signification.
