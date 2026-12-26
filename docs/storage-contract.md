# Contrat de stockage pAIllasse

Statut : contrat du stockage navigateur, base IndexedDB version 4. Le schéma métier des payloads reste versionné indépendamment.

## Base

- Nom : `paillasse-browser`
- Version IndexedDB : `4`
- Version d'enveloppe générique : `STORAGE_SCHEMA_VERSION = 1`
- Isolation : les magasins métier utilisent `productId` dans leurs clés primaires ou index.

La base comporte les magasins suivants :

| Magasin | Clé primaire | Index |
|---|---|---|
| `projects` | `[productId, id]` | `byProduct` |
| `turns` | `[productId, id]` | `byProduct`, `byProductProject` |
| `settings` | `[productId, key]` | `byProduct`, `byProductProject` |
| `operations` | `[productId, opId]` | `byProduct`, `byProductProject`, `byProductType` |
| `conversations` | `[productId, id]` | `byProduct`, `byProductProject`, `byProductScope` |
| `messages` | `[productId, id]` | `byProductConversation`, `byProductCreatedAt` |
| `documents` | `[productId, id]` | `byProduct`, `byProductProject`, `byProductScope`, `byProductOwner`, `byProductUpdatedAt` |
| `migrationMarkers` | `id` | — |

Les magasins `projects`, `turns`, `settings`, `operations`, `conversations` et `documents` possèdent des index qui permettent de borner les lectures et suppressions par produit et, lorsque pertinent, par projet. Les messages sont indexés par conversation et date de création.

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

## API et responsabilités

`browser/src/storage/indexeddb.js` ouvre la base et fournit les opérations de lecture/écriture des projets, tours, paramètres, opérations, conversations, messages et documents. Les transactions d'écriture sont regroupées par magasin ; les suppressions de projet opèrent dans le périmètre du produit et du projet.

Les espaces expérimentaux et de travail historiques sont stockés dans des paramètres (`experiments:<projectId>`, `laboratory:workspace:<projectId>`). Le modèle formel est persisté séparément sous `formal-experiments:<projectId>` via `browser/src/experiments/formal-store.js`. Il réutilise le magasin `settings` sans migration ni réécriture des anciens payloads. `updateSetting` effectue lecture, réduction pure et écriture dans une seule transaction IndexedDB `readwrite`, ce qui sérialise les commandes concurrentes entre onglets et évite les mises à jour perdues. La migration des branches historiques vers les nouveaux objets reste à concevoir explicitement et ne se fait pas automatiquement.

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

Les magasins et index ci-dessus décrivent la version 4 du code IndexedDB. Ils ne signifient pas que tous les parcours d'interface ou toutes les migrations métier sont achevés.

Les exports/imports et la future persistance du modèle formel doivent rester indépendants des détails IndexedDB. Les identifiants logiques et les identifiants de révision devront être conservés à l'export, ainsi que les relations de provenance.
