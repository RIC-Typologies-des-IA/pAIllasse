# Contrat de stockage pAIllasse

Statut : contrat v1 implémenté dans le client navigateur. Le shell initialise le stockage pour chaque produit et lance la reprise non destructive lorsque le produit chargé est Assistant ICARE.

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
  "productId": "org.ric.assistant-icare",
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
  "productId": "org.ric.assistant-icare",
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
  "productId": "org.ric.assistant-icare",
  "key": "workspace:project-id",
  "projectId": "project-id",
  "schemaVersion": 1,
  "value": {}
}
```

Le socle n'interprète pas les champs contenus dans `payload` ou `value`. Le produit reste responsable de leur schéma et de leur évolution.

## API actuelle

Le module `browser/src/storage/indexeddb.js` expose l'ouverture de la base, les opérations sur les projets, les tours et les paramètres, ainsi que la suppression d'un projet dans le périmètre d'un seul produit. `browser/src/storage/initialize.js` ouvre le stockage au démarrage et déclenche la migration uniquement lorsque l'identifiant du produit est `org.ric.assistant-icare`.

Les clés composées assurent l'isolation. La suppression d'un projet ne touche ni un autre produit, ni les paramètres globaux qui ne sont pas rattachés à ce projet.

## Reprise ICARE

L'adaptateur `browser/src/storage/legacy-icare-migration.js` lit la base `icare-browser` version 1 et convertit chaque enregistrement vers une enveloppe pAIllasse.

- Le produit cible est `org.ric.assistant-icare`.
- Les identifiants historiques sont conservés.
- Les objets d'origine restent intacts dans `payload` ou `value`.
- Les clés `CryptoKey` et les secrets chiffrés sont copiés comme données structurées, sans les déchiffrer ni les afficher.
- Chaque magasin possède un marqueur de migration écrit dans la même transaction que ses données.
- Une migration interrompue peut reprendre magasin par magasin.
- Une migration ne remplace jamais des données pAIllasse préexistantes sans marqueur.
- La base historique n'est jamais modifiée ni supprimée.

La copie des préférences localStorage est séparée et non destructive. Les anciennes clés restent présentes. Le shell affiche l'état de la reprise et les volumes copiés ; en cas d'échec, il signale que la base historique est restée intacte.

## Limites

Le parcours d'import de sauvegardes inter-origines n'est pas encore branché. Si la PWA ne partage pas l'origine de l'ancienne application, aucune base locale ICARE ne sera visible et l'import manuel restera nécessaire.

Les enregistrements ICARE sont conservés sous forme opaque. Le futur adaptateur produit ICARE sera seul à les interpréter et à les transformer vers son modèle métier.
