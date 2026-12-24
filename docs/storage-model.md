# Modèle de stockage local pAIllasse

Statut : schéma local v2 (migration additive depuis v1), coffre de credentials et façade générique de lecture historique implémentés. Les adaptateurs de migration propres à un produit restent dans le dépôt de ce produit.

## 1. Isolation par produit

Chaque produit utilise une base IndexedDB distincte :

`paillasse-<productId>`

L'identifiant vient de `product.json` (`storage.productId`) et doit être un identifiant stable en minuscules. Aucun produit ne partage implicitement ses données avec un autre.

Le socle n'ouvre, ne renomme, ne migre et ne supprime automatiquement aucune base historique. Il ne contient pas de logique qui connaisse le nom `icare-browser` ou la structure d'un produit particulier.

## 2. Magasins v2

| Magasin | Clé primaire | Rôle générique | Index |
|---|---|---|---|
| `projects` | `id` | Identité durable et métadonnées des projets | — |
| `conversations` | `id` | Métadonnées des conversations, portée, visibilité et propriétaire | `scope`, `projectId`, `ownerId`, `updatedAt` |
| `messages` | `id` | Messages et tours de conversation | `projectId`, `branchId`, `conversationId`, `createdAt` |
| `artifacts` | `id` | Documents, prompts, workflows et autres artefacts typés | `projectId`, `kind` |
| `experiments` | `id` | Branches, configurations et exécutions expérimentales | `projectId`, `parentId`, `branchId` |
| `operations` | `opId` | Journal d'opérations collaboratives | `projectId`, `createdAt` |
| `settings` | `id` | Paramètres et métadonnées locales du produit | `projectId` |
| `blobs` | `id` | Pièces jointes et objets binaires | `projectId` |

La migration v1 → v2 est additive : elle crée le magasin `conversations` et l'index `messages.conversationId` sans réécrire les enregistrements existants. Les anciens messages sans `conversationId` restent inchangés.

Les fonctions de stockage sont génériques : ouverture de base namespacée, lecture, lecture par index, ajout sans écrasement, mise à jour et suppression d'un enregistrement. Les décisions métier et les règles de suppression de projet ne sont pas cachées dans cette couche.

## Journal collaboratif générique

Le magasin `operations` peut contenir des mises à jour binaires Yjs sous le type `yjs.document.update`, version 1. Chaque enregistrement est rattaché à un projet et à une ressource stable ; les mises à jour sont ajoutées sans écraser les précédentes. À l'ouverture, le document ne rejoue que les enregistrements correspondant au projet, à la ressource, au type et à la version attendus.

Ce journal est une nouvelle zone de données pAIllasse. Il ne transforme ni les anciens tours ICARE ni le journal SQLite de `pi-runtime`. La réplication distante et l'import des données historiques restent des responsabilités séparées.

## 3. Secrets locaux

Le coffre pAIllasse utilise Web Crypto et AES-GCM :
- une clé non exportable est stockée comme `CryptoKey` dans IndexedDB ;
- chaque secret est chiffré avec un vecteur d'initialisation aléatoire ;
- chaque credential est stocké séparément sous un identifiant de fournisseur/tâche ;
- la création initiale de la clé utilise un ajout atomique pour éviter que deux onglets créent des clés concurrentes ;
- aucun secret en clair n'est écrit dans `product.json`, dans les logs ou dans les ressources statiques.

L'API générique expose `decryptCredentialPayload(key, record)` et `saveCredential(database, id, secret)`. Un adaptateur de produit peut ainsi déchiffrer un format historique dans le navigateur, puis rechiffrer le secret avec la clé propre à la nouvelle base, sans copier l'ancienne clé. Le socle ne connaît ni les noms de champs historiques ni les fournisseurs du produit.

## 4. Reprise des données historiques

La compatibilité des données est volontairement séparée du cœur. Le runtime expose `openExistingDatabaseReadOnly({ name })`, qui :
- vérifie d'abord que la base existe via l'inventaire IndexedDB ;
- renvoie `null` si elle n'existe pas, sans créer de base vide ;
- expose une façade limitée à `hasStore`, `get`, `getAll` et `close` ;
- n'expose aucun objet `IDBDatabase` brut ni méthode d'écriture.

Le dépôt de chaque produit implémente son adaptateur de migration, car lui seul connaît les structures et les règles métier de ses données. Cet adaptateur doit être explicite, idempotent, non destructif et signaler les conflits. Il peut utiliser la façade de lecture et les primitives génériques de chiffrement du socle.

Pour Assistant ICARE, l'adaptateur propre au produit devra lire `icare-browser` v1 (`projects`, `turns`, `settings`), préserver les records historiques avant de les interpréter, traiter séparément les paramètres workspace/experiments et rechiffrer les credentials. Cette migration n'est pas encore livrée dans le dépôt Assistant-ICARE ; elle ne doit pas être présentée comme disponible.

## 5. État de livraison

- [x] Base et magasins génériques namespacés.
- [x] CRUD et index testés avec IndexedDB simulé.
- [x] Coffre AES-GCM générique et tests de round-trip.
- [x] Test de concurrence de création de clé.
- [x] Façade de lecture seule des bases existantes, sans création si absentes.
- [x] Primitive générique de déchiffrement pour les adaptateurs de migration produit.
- [ ] Adaptateur de migration ICARE dans le dépôt Assistant-ICARE.
- [ ] Parcours d'import et rapport de reprise visibles dans l'interface produit.
- [ ] Parcours complet de sauvegarde/restauration dans un vrai navigateur.

Les éléments non cochés ne sont pas annoncés comme disponibles.
