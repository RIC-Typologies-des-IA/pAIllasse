# Contrat de stockage pAIllasse

Statut : contrat v1 du runtime navigateur. Les magasins et primitives sont génériques ; les adaptateurs de reprise propres à un produit résident dans le dépôt de ce produit.

## Base

- Nom : `paillasse-browser`
- Version : `1`
- Magasins : `projects`, `turns`, `settings`, `migrationMarkers`

Les trois magasins de données utilisent une clé composée incluant `productId`. Deux produits peuvent donc employer le même identifiant de projet, de tour ou de paramètre sans collision.

| Magasin | Clé primaire | Index |
|---|---|---|
| `projects` | `[productId, id]` | `byProduct` |
| `turns` | `[productId, id]` | `byProduct`, `byProductProject` |
| `settings` | `[productId, key]` | `byProduct`, `byProductProject` |
| `migrationMarkers` | `id` | — |

## Enveloppes

Les enregistrements génériques exposent les métadonnées nécessaires au socle et gardent les données métier dans un champ opaque `payload` ou `value`.

Projet :

```json
{
  "productId": "org.example.product",
  "id": "project-id",
  "schemaVersion": 1,
  "title": "Titre du projet",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-02T00:00:00.000Z",
  "payload": {}
}
```

Tour de conversation :

```json
{
  "productId": "org.example.product",
  "id": "turn-id",
  "projectId": "project-id",
  "schemaVersion": 1,
  "kind": "conversation-turn",
  "payload": {}
}
```

Paramètre :

```json
{
  "productId": "org.example.product",
  "key": "workspace:project-id",
  "projectId": "project-id",
  "schemaVersion": 1,
  "value": {}
}
```

Le socle n'interprète pas les champs contenus dans `payload` ou `value`. Le produit reste responsable de leur schéma et de leur évolution.

## API générique

Le module `browser/src/storage/indexeddb.js` expose l'ouverture de la base, les opérations sur les projets, les tours et les paramètres, ainsi que la suppression d'un projet dans le périmètre d'un seul produit.

Pour les reprises historiques, le socle fournit uniquement des primitives neutres :

- `openExistingDatabaseReadOnly({ name })` ouvre une base existante sans la créer et n'expose que `hasStore`, `get`, `getAll` et `close`.
- `countProductRecords(db, storeName, productId)` compte les enregistrements déjà présents dans un périmètre produit avant import.
- `commitProductImportBatch(db, { productId, storeName, records, marker })` ajoute un lot et son marqueur dans une transaction atomique. Les écritures sont add-only ; elles ne remplacent jamais un enregistrement existant.

Le socle ne connaît ni le nom d'une base historique, ni les noms de ses magasins, ni les clés de paramètres, ni les transformations de domaine.

## Extensions produit et reprise

`browser/src/storage/initialize.js` ouvre le stockage générique puis, si le build a explicitement inclus une extension approuvée, appelle son contrat versionné `PAILLASSE_PRODUCT_EXTENSION` API v1.

- Le descripteur JSON ne charge jamais de code exécutable.
- Le produit implémente son adaptateur de reprise dans son propre dépôt.
- L'adaptateur découvre et lit ses sources historiques en lecture seule.
- Il conserve les identifiants et les payloads d'origine avant de les interpréter.
- Il utilise des marqueurs idempotents et signale les conflits plutôt que d'écraser des données cibles.
- La source historique n'est jamais modifiée ni supprimée par pAIllasse.
- En cas d'échec, le runtime ferme la connexion cible et expose une erreur de reprise.

Les primitives cryptographiques génériques et le coffre de credentials restent dans pAIllasse. Le produit peut conserver ou transformer ses formats historiques chiffrés sans exposer de secrets en clair au descripteur ou aux journaux.

## Limites

Le socle ne fournit pas de migration universelle entre produits. Chaque produit doit tester son adaptateur sur une copie de ses données historiques, y compris les reprises partielles, les conflits, les credentials et les interruptions.

Le parcours d'import de sauvegardes inter-origines et la restauration complète de la PWA restent des capacités distinctes du simple accès en lecture seule à une base historique.
