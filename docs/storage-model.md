# Modèle de stockage local pAIllasse

Statut : schéma local v1 et importeur programmatique ICARE v1 implémentés ; le parcours d'import n'est pas encore intégré à l'interface.

## 1. Isolation par produit

Chaque produit utilise une base IndexedDB distincte :

`paillasse-<productId>`

L'identifiant vient de `product.json` (`storage.productId`) et doit être un identifiant stable en minuscules. Le produit Assistant ICARE utilisera donc son propre espace, sans ouvrir ni renommer automatiquement l'ancienne base `icare-browser`.

Le socle n'effectue aucune suppression ou réinitialisation d'une base historique.

## 2. Magasins v1

| Magasin | Clé primaire | Rôle générique | Index |
|---|---|---|---|
| `projects` | `id` | Identité durable et métadonnées des projets | — |
| `messages` | `id` | Messages et tours de conversation | `projectId`, `branchId`, `createdAt` |
| `artifacts` | `id` | Documents, prompts, workflows et autres artefacts typés | `projectId`, `kind` |
| `experiments` | `id` | Branches, configurations et exécutions expérimentales | `projectId`, `parentId`, `branchId` |
| `operations` | `opId` | Journal d'opérations collaboratives | `projectId`, `createdAt` |
| `settings` | `id` | Paramètres et métadonnées locales du produit | `projectId` |
| `blobs` | `id` | Pièces jointes et objets binaires | `projectId` |

Les fonctions de stockage sont génériques : ouverture de base namespacée, lecture, lecture par index, ajout sans écrasement, mise à jour et suppression d'un enregistrement. Les décisions métier et les règles de suppression de projet ne sont pas cachées dans cette couche.

## 3. Secrets locaux

Le coffre pAIllasse utilise Web Crypto et AES-GCM :
- une clé non exportable est stockée comme `CryptoKey` dans IndexedDB ;
- chaque secret est chiffré avec un vecteur d'initialisation aléatoire ;
- chaque credential est stocké séparément sous un identifiant de fournisseur/tâche ;
- la création initiale de la clé utilise un ajout atomique pour éviter que deux onglets créent des clés concurrentes ;
- aucun secret en clair n'est écrit dans `product.json`, dans les logs ou dans les ressources statiques.

Un adaptateur `migrateLegacyCredentialVault` sait lire l'ancien couple `credential-encryption-key-v1` / `credential-vault-v1`, déchiffrer les champs historiques text/audio/scoring et les rechiffrer avec la clé propre à la nouvelle base. Il ne copie pas l'ancienne clé et n'écrase pas les credentials déjà présents. Cet adaptateur n'est pas encore déclenché automatiquement par un assistant d'import.

## 4. Compatibilité avec `icare-browser`

La base historique Assistant-ICARE est en version 1 et contient les magasins `projects`, `turns` et `settings`. Les branches et expériences sont persistées dans des entrées de paramètres liées au projet ; le coffre historique contient une clé Web Crypto non exportable et les valeurs chiffrées correspondantes.

La stratégie de reprise est la suivante :
1. l'utilisateur déclenche explicitement l'import depuis son navigateur ;
2. le lecteur vérifie l'existence de la base historique sans la créer s'il n'existe pas ;
3. les projets et tours sont copiés vers les magasins génériques sous une enveloppe conservant le record historique original ;
4. les entrées workspace/experiments sont préservées sans réinterprétation prématurée de leur schéma ;
5. le coffre est migré séparément par déchiffrement local puis rechiffrement avec la nouvelle clé ;
6. chaque import est idempotent : les éléments déjà importés sont ignorés, les conflits sont signalés ;
7. la base source reste intacte jusqu'à validation explicite de la reprise et de l'export de sauvegarde.

L'importeur programmatique compare et rapporte les éléments importés, déjà présents, en conflit et les tours orphelins. Il peut être relancé sans écraser les données déjà importées. Il reste à comparer les nombres de projets, de tours, de paramètres et de credentials migrés sur un profil navigateur réel, puis à vérifier un échantillon de projets et de branches. Une importation partielle ne devra jamais être présentée comme une restauration complète.

## 5. État de livraison

- [x] Base et magasins génériques namespacés.
- [x] CRUD et index testés avec IndexedDB simulé.
- [x] Coffre AES-GCM générique et tests de round-trip.
- [x] Test de concurrence de création de clé.
- [x] Adaptateur de migration des credentials historiques.
- [ ] Lecteur historique en lecture seule.
- [ ] Importeur projets/tours/workspace/expériences.
- [ ] Rapport de conflits et reprise idempotente visible dans l'interface.
- [ ] Parcours complet de sauvegarde/restauration dans un vrai navigateur.

Les éléments non cochés ne sont pas annoncés comme disponibles.
