# Extensions produit approuvées

Statut : contrat initial d'initialisation produit implémenté dans `browser/src/storage/initialize.js`.

## Principe de confiance

Un descripteur produit est une donnée déclarative. Il peut activer des capacités déjà enregistrées dans pAIllasse, mais il ne peut pas fournir de JavaScript, de module à importer ou de chemin d'exécution arbitraire.

Une extension produit est du code versionné dans le dépôt du produit, intégré explicitement au build de distribution par le mainteneur du déploiement. Elle n'est jamais chargée à partir d'une URL choisie dans `product.json`.

Le build produit expose, avant le démarrage de `app.bundle.js`, un objet optionnel :

```js
globalThis.PAILLASSE_PRODUCT_EXTENSION = Object.freeze({
  apiVersion: 1,
  initializeStorage: async ({ product, db }) => ({
    recovery: { status: "not-required", counts: {} },
    preferences: { themeCopied: false, navigationCopied: false }
  })
});
```

Le contrat public actuel est volontairement réduit à `initializeStorage({ product, db })`. L'extension peut appeler les API génériques exportées par pAIllasse ; elle ne reçoit pas de privilège implicite supplémentaire.

## Propriété des migrations

- pAIllasse possède l'ouverture de sa base, les magasins génériques, les transactions, les marqueurs, les primitives cryptographiques génériques et les API de lecture historique en lecture seule (`openExistingDatabaseReadOnly`). Les imports sont ajoutés par `commitProductImportBatch`, qui écrit atomiquement un lot et son marqueur sans écraser les enregistrements existants. `countProductRecords` permet au produit de détecter les données préexistantes avant une reprise.
- Le produit possède la découverte de ses anciennes bases, la compréhension de ses magasins historiques, les transformations métier, les correspondances d'identifiants et la politique de reprise de ses préférences.
- Une migration produit est explicite, idempotente, non destructive et signale les conflits. La source historique n'est jamais supprimée par le runtime générique.
- Une extension absente signifie « aucune migration produit requise » ; le runtime ne doit pas inférer un produit à partir de son identifiant ou d'un nom de base.

## Cycle de vie

1. pAIllasse valide le descripteur produit.
2. pAIllasse ouvre son stockage namespacé.
3. Si une extension approuvée est présente dans le build, pAIllasse lui transmet le descripteur validé et la connexion générique.
4. L'extension effectue ses opérations métier via les API du socle.
5. En cas d'échec, pAIllasse ferme la connexion et expose une erreur de reprise ; il ne démarre pas un espace partiellement initialisé.

## Limites

Ce contrat ne permet pas encore à une extension d'ajouter des vues, des outils agentiques ou des exécuteurs de workflow. Ces interfaces feront l'objet de contrats distincts, versionnés et testés. Ne pas élargir cet objet global par opportunisme.
