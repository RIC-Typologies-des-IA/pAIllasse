# Contrat de configuration des produits

Statut : contrat v1 implémenté dans `browser/product.schema.json` et `browser/src/product-config.js`. Les profils d'inférence et leurs références de credentials sont validés avant le démarrage.

## Rôle

Un produit est un ensemble de données déclaratives chargé par la PWA pAIllasse. Il personnalise l'environnement sans embarquer une seconde application ni introduire une dépendance du socle vers le produit.

Le premier consommateur sera Assistant ICARE.

## Exemple d'utilisation visé

```js
const product = await loadProductConfiguration(productUrl);
const application = await createPaillasseApplication({ product });
await application.start();
```

Le chargeur valide le document avant de modifier l'interface ou d'ouvrir les espaces de stockage du produit.

## Structure proposée

```json
{
  "schemaVersion": 1,
  "id": "org.ric.assistant-icare",
  "version": "0.1.0",
  "identity": {
    "title": "Assistant ICARE",
    "subtitle": "Dialogue méthodologique",
    "description": "Environnement d'expérimentation ICARE",
    "locale": "fr-FR"
  },
  "content": {
    "welcome": "./content/welcome.md",
    "systemPrompt": "./content/system-prompt.md",
    "documents": []
  },
  "capabilities": {
    "inference": ["llm", "transcription", "scoring"],
    "experiments": true,
    "workflows": true,
    "collaboration": true,
    "annotations": true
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
    "criteria": [],
    "mode": "multilabel"
  },
  "prompts": {
    "defaultId": "system",
    "items": [
      { "id": "system", "name": "Prompt système", "kind": "builtin", "task": "llm", "resourceUrl": "./prompts/system.md" }
    ]
  },
  "workflow": {
    "default": "./workflows/default.json"
  },
  "collaboration": {
    "policy": "./policies/access.json"
  }
}
```

Cet exemple illustre les responsabilités. Le schéma JSON v1 formalise les champs et les types ; le chargeur applique également des contrôles de sécurité sur les endpoints et les références de credentials.

## Règles du contrat

- `schemaVersion` versionne la structure du descripteur. `version` versionne le produit.
- `id` est stable et indépendant du nom affiché.
- `identity` contient uniquement l'identité éditoriale. Le logo RIC reste fourni par pAIllasse.
- `content` référence des ressources documentaires. Les chemins relatifs sont résolus depuis l'URL du descripteur.
- `capabilities` ne peut activer que des capacités présentes dans le registre du socle.
- `inference.profiles` configure les fournisseurs, tâches, endpoints, modèles et références vers les secrets locaux. Les secrets ne sont jamais stockés dans le descripteur. Les tâches génériques sont `llm`, `transcription` et `scoring`.
- `scoring.criteria` définit des critères génériques identifiés par des clés stables. Aucun nom de dimension n'est réservé par pAIllasse.
- `prompts.items` déclare les prompts fournis en lecture seule par le produit ; les prompts personnels restent dans l'espace de travail.
- `workflow.default` référence un workflow validé par le moteur générique.
- `collaboration.policy` référence une politique déclarative de rôles et d'opérations. Le moteur d'autorisation reste dans pAIllasse.
- Une configuration inconnue ou invalide doit produire une erreur explicite. Le socle ne doit pas démarrer silencieusement avec une configuration partielle.

## Sécurité

Une configuration produit est une entrée externe. Le chargeur valide les types, les tailles, les URL, les versions et les capacités autorisées.

Le descripteur ne contient ni clé API, ni jeton de session, ni clé privée, ni code exécutable. Les secrets restent dans le coffre local ou dans le fournisseur de secrets de l'organisation.

`resolveProductResourceUrl` contrôle l'origine des ressources. Le chargeur récupère et met en cache les prompts référencés par `resourceUrl`. Le chargement des autres documents et la vérification d'empreintes de ressources seront ajoutés avec le gestionnaire d'assets.

## Compatibilité

Le chargeur accepte uniquement les versions de schéma qu'il prend en charge. Une future version incompatible du schéma exige une nouvelle version explicite et une stratégie de compatibilité. Le socle ne réinterprète jamais silencieusement un ancien champ avec une autre signification.


## Épinglage dans une expérience

Le descripteur chargé n'est pas lui-même la configuration expérimentale. Lorsqu'une configuration expérimentale utilise un produit, l'appelant crée un contexte immuable avec `createProductContext(configuration, { extensionVersions })` depuis `browser/src/product-config.js`, puis le transmet à la commande de création ou de révision de configuration expérimentale.

Ce contexte contient l'identifiant et la version du produit, la version de schéma du descripteur, son empreinte SHA-256 canonique et les versions des extensions utilisées. Il est inclus dans l'empreinte de la révision expérimentale et recopié dans chaque Run. Un changement du descripteur ou d'une extension ne réécrit donc jamais les anciens runs.

Le contexte ne contient aucun secret. Les références de credentials restent des références non sensibles ; leur résolution est réservée au service d'inférence au moment de l'exécution.
