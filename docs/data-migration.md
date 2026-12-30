# Données existantes et stratégie de migration

Statut : inventaire et stratégie de référence. L'adaptateur de copie non destructive est implémenté et déclenché au démarrage lorsque le descripteur chargé porte l'identifiant `identifiant du produit source historique`.

## Objectif

Construire un stockage propre pour pAIllasse sans perdre la possibilité de reprendre les données créées par application source historique.

La priorité est la qualité du nouveau modèle. La compatibilité avec les données existantes est recherchée lorsqu'elle reste simple, vérifiable et non destructive. Elle ne doit pas imposer au socle une architecture incohérente.

## Stockage actuel observé

Le client navigateur historique ouvre une base IndexedDB :

- Nom : `base navigateur historique`
- Version : `1`
- Object stores : `projects`, `turns`, `settings`
- `projects` : clé primaire `id`
- `turns` : clé primaire `id`, index `projectId`
- `settings` : clé primaire `id`

Les données de projet et de conversation sont enregistrées dans `projects` et `turns`. Les autres espaces sont stockés sous forme d'enregistrements identifiés dans `settings`.

Clés identifiées dans le code :

| Clé ou préfixe | Contenu |
|---|---|
| `workspace:<projectId>` | espace de travail du produit source, critères, propositions, relations, documents, pièces jointes et instantanés |
| `experiments:<projectId>` | branches, exécutions et instantanés de configuration expérimentale |
| `laboratory:workspace:<projectId>` | profils, documents personnalisés, bibliothèque de prompts, commentaires, annotations, propositions communautaires et traces |
| `inference`, `inference-text`, `inference-transcription` | paramètres des fournisseurs d'inférence |
| `inference-gateway-config` et anciennes clés de routage | configuration des gateways et des routes |
| `credential-encryption-key-v1`, `credential-vault-v1` | clé CryptoKey non exportable et secrets chiffrés du coffre local |

Les paramètres de navigation et le thème utilisent aussi localStorage. Les clés observées incluent `ancienne clé de navigation` et `ancienne clé de thème`.

Les pièces jointes peuvent contenir le fichier original encodé en base64, ainsi que du texte extrait. Elles peuvent atteindre 25 Mo chacune. Une migration doit donc éviter les copies intermédiaires non bornées et vérifier les tailles avant écriture.

## Formats d'export existants

Le client sait produire un export de projet :

- `format` : `format d'export historique de projet`
- `version` : `1`
- `project` : projet source
- `turns` : conversations du projet
- `workspace` : espace de travail du projet
- `experiments` : branches et exécutions

L'import crée actuellement un nouvel identifiant de projet et de nouveaux identifiants de tours. Il conserve les identifiants sources dans les métadonnées d'import et remappe les références de branches connues.

Le client reconnaît aussi un format global `base navigateur historique-export` version 1. Le parcours complet de création de ce format doit être confirmé avant d'en faire une dépendance du nouvel importateur.

Les clés API ne sont pas incluses dans les exports de projet. Le coffre chiffré est conservé dans IndexedDB et repose sur une CryptoKey stockée séparément.

## Avantage de déploiement sur GitHub Pages

L'application source historique est publiée sous :

`https://ric-typologies-des-ia.github.io/application source historique/`

Si pAIllasse est publiée sous le même hôte GitHub Pages, par exemple sous le chemin `/pAIllasse/`, les deux applications ont la même origine web. IndexedDB et localStorage sont partagés entre les chemins d'un même hôte, sous réserve de conserver le même schéma, protocole et port.

Le Service Worker reste limité à son périmètre d'enregistrement. Le cache de l'ancienne application ne doit donc pas être confondu avec le stockage utilisateur partagé.

Cette possibilité permet une reprise locale sans export manuel, mais elle dépend du maintien de la même origine. Une publication sur un autre domaine exige un import explicite.

## Stratégie de migration proposée

### Étape 1 — Lecture seule et inventaire

Lire la base historique sans la modifier. Relever les stores, volumes, clés, versions de documents, références croisées et présence des pièces jointes. Ne jamais supposer qu'un profil ou un projet est vide.

### Étape 2 — Nouveau stockage pAIllasse

Le contrat v1 est implémenté dans `docs/storage-contract.md` et `browser/src/storage/indexeddb.js`. Les clés composées isolent les données par produit. Les objets métier restent opaques dans `payload` ou `value`; le socle n'interprète pas les critères métier du produit source ni les objets de son ontologie.

### Étape 3 — Adaptateur de reprise

L'adaptateur `browser/src/storage/legacy-product-migration.js` lit `base navigateur historique` version 1 et convertit les enregistrements vers les enveloppes pAIllasse sans écrire dans la base source. Un adaptateur distinct permet également de réimporter les anciens fichiers `ancien format de personnalisation`. Le module `browser/src/storage/initialize.js` l'exécute au démarrage du produit source et l'interface affiche le résultat.

La reprise est idempotente magasin par magasin. Un marqueur est écrit dans la même transaction que les données copiées. Une migration interrompue peut reprendre sans dupliquer les enregistrements.

### Étape 4 — Vérification

Comparer avant et après migration :

- nombre et identifiants des projets ;
- nombre de tours par projet ;
- nombre de branches et d'exécutions ;
- nombre de profils, documents, commentaires et annotations ;
- nombre et taille des pièces jointes ;
- paramètres de fournisseurs et de routage ;
- présence et capacité de déchiffrement du coffre local.

Les clés et secrets ne sont jamais affichés dans les rapports de validation.

### Étape 5 — Conservation

La base historique `base navigateur historique` reste intacte après migration. Aucun code ne la supprime automatiquement. Sa suppression éventuelle sera une décision séparée, après sauvegarde et validation de la reprise.

### Étape 6 — Import inter-origines

Conserver un adaptateur d'import pour les exports historiques existants. L'importeur accepte les versions documentées, vérifie les références et signale les champs inconnus ou non repris. Il ne remplace pas un projet existant sans action explicite.

## Invariants

- La source historique est en lecture seule.
- Une migration répétée ne crée pas de doublons.
- Une migration interrompue peut reprendre.
- Les identifiants et relations sont préservés ou remappés de manière traçable.
- Les pièces jointes restent intégrales.
- Les secrets ne sont ni exportés ni exposés.
- Aucune migration n'efface la source.
- Un rapport de vérification est produit avant que la nouvelle application devienne le chemin principal.

## Points non encore vérifiés

- Les valeurs exactes de tous les champs et versions d'objets dans les données réelles des navigateurs.
- La migration de la CryptoKey non exportable dans tous les navigateurs cibles.
- Le comportement du stockage local sur les profils de navigateur et installations PWA existants.
- La création complète du format global `base navigateur historique-export`.
- Les données du runtime Pi et les éventuelles données serveur. Elles ne sont pas dans la base IndexedDB du client navigateur et suivent une stratégie séparée.
