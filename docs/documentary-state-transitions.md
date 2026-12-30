# Transitions d'état documentaires et protocoles de partage

Ce document complète le [modèle documentaire formel](documentary-domain-model.md). Il décrit les états observables et les commandes qui font passer les ressources, versions, droits et publications d'un état à l'autre.

## 1. Machines d'état séparées

Ne pas créer un seul champ status qui mélangerait le cycle de vie du document, celui du partage et celui des droits. Ce sont trois machines orthogonales.

### 1.1 Espace de travail

```
absent -> open -> dirty -> checkpointing -> clean
                   |             |
                   |             +-> conflict -> resolving -> dirty
                   +-> abandoned
```

- open : espace chargé et vérifié.
- dirty : changements locaux non checkpointés.
- checkpointing : commit d'une version à partir d'une révision parente attendue.
- clean : espace aligné sur la version de référence.
- conflict : le parent attendu a changé ou un merge est requis.
- abandoned : espace de travail fermé sans publication ; ses données locales suivent la politique de conservation.

L'espace peut être personnel ou partagé. Une présence dans un espace partagé ne signifie pas que chaque changement devient immédiatement une version publiée.

### 1.2 Version

```
draft (workspace state) -> prepared -> committed -> superseded
                                  \-> rejected
```

Une version committed est immuable. superseded signifie qu'une version plus récente est devenue la tête d'une branche ; cela ne supprime pas l'ancienne version. Une version rejetée n'est jamais présentée comme publiée.

### 1.3 Grant et accès

```
absent -> pending -> active -> revoked
                   |          |
                   +-> expired|
                              +-> (historical access remains bounded)
```

Le statut revoked ou expired interdit toute nouvelle acquisition par ce grant. L'accès aux versions déjà acquises est évalué séparément via le journal local d'acquisition et les droits historiques figés.

### 1.4 Publication d'un bundle

```
draft -> validating -> prepared -> committed
             |             |
             +-> rejected  +-> aborted
```

Seul committed est découvrable et lisible comme publication complète. prepared est invisible aux lecteurs. Un timeout de commit est résolu en interrogeant l'identifiant idempotent, pas en créant une deuxième publication.

## 2. Table des commandes

| Commande | Préconditions | Effet atomique | Échec |
|---|---|---|---|
| checkpoint | Droits edit_workspace et commit_version sur workspace, parent attendu connu | Crée une version immuable et déplace la tête de branche | Conflit ; aucune écriture partielle |
| fork | Version source acquise et droit derive | Crée un workspace privé avec provenance | Refus si version non acquise |
| grantSnapshot | Droit publish, version committed | Grant limité à la version et acquisition lors de réception | Pas de grant si la version change ou n'est pas lisible |
| grantStream | Droit publish et manage_access | Grant couvrant les versions futures selon politique | Pas d'abonnement implicite |
| acquire | Grant actif, version dans sa portée, intégrité vérifiée | Enregistre la version acquise après réception complète | Pas d'acquisition partielle |
| revoke | Droit manage_access | Journalise la révocation et ferme les abonnements futurs | Idempotent ; aucun retour à active |
| derive | Version déjà acquise, droit historique derive | Crée une nouvelle lignée privée | Ne réactive pas le grant source |
| publishBundle | Toutes dépendances résolues, droits vérifiés | Publie manifeste, contenu et grant en une transaction logique | Aucun bundle visible |
| merge | Deux parents acquis et droits edit_workspace et commit_version sur destination | Crée une version avec deux parents et résolution explicite | Conflit non résolu : pas de commit |

## 3. Cas critique : partager une version puis révoquer

Supposons un document avec les versions V1, V2, V3 et un destinataire B.

1. V1 est committed dans l'espace privé de A.
2. A partage V1 en snapshot avec B.
3. B reçoit intégralement V1 ; l'acquisition (B, V1) est enregistrée.
4. A crée V2 et partage un flux de versions futures avec B.
5. B acquiert V2.
6. A révoque le grant.
7. A crée V3.

Résultat attendu :

| Opération de B | Résultat |
|---|---|
| Lire V1 | Autorisé : acquise avant révocation |
| Lire V2 | Autorisé : acquise avant révocation |
| Lire V3 | Refusé : postérieure à la révocation |
| Recevoir les notifications de nouvelles versions | Refusé |
| Synchroniser le workspace partagé | Refusé |
| Dériver V1 ou V2 dans son espace personnel | Autorisé selon le droit historique derive |
| Modifier l'historique partagé de A | Refusé |
| Publier une dérivation vers le groupe | Nouveau grant requis |

La révocation ne peut pas rappeler les octets déjà copiés. L'interface ne doit jamais promettre l'effacement des copies locales ou des exports.

## 4. Partage monolithique d'une expérience privée

Un bundle peut contenir une version privée d'un document ; une conversation privée et son historique ; une branche issue d'un message précis ; une version de prompt ; une configuration de harnais et son graphe de routage ; des exécutions, sorties et traces ; des pièces jointes et représentations dérivées.

La commande construit un manifeste avec références exactes et fermeture de dépendances. Elle ne modifie pas les ACL des originaux. Le destinataire acquiert le bundle et les versions explicitement embarquées ; il ne reçoit pas les versions privées ultérieures ni l'accès au workspace d'origine.

Si une ressource est exclue, le manifeste indique cette exclusion. Si une dépendance est référencée sans être embarquée, le destinataire doit avoir un grant indépendant ; sinon la validation échoue. Il est interdit de publier un manifeste qui semble complet mais dont les dépendances sont inaccessibles.

## 5. Héritage des droits et « poupées russes »

Pour une ressource R incluse dans un espace de projet P, lui-même membre d'une équipe T :

```
candidate_grants = union(
  inherited_grants(actor, R, P, T, operation, version)
)
effective = candidate_grants
            ∩ parent_permission_ceilings
            ∩ local_restrictions
            ∩ temporal_and_revocation_constraints
            minus_applicable_explicit_denials
```

Les grants explicitement héritables sont cumulés, puis bornés par les plafonds de chaque niveau. L'absence de grant local ne bloque donc pas un droit hérité. Un refus à un niveau parent ne peut pas être annulé par un grant plus bas. Les délégations explicites peuvent transmettre un sous-ensemble des droits, jamais davantage que ceux que le délégant détient. Un droit d'équipe peut s'appliquer aux ressources incluses selon la politique ; un droit public reste une publication explicite.

Une ressource peut être personnelle, d'équipe ou publique. Le changement de portée n'est pas une simple mutation de champ : il crée une transition de publication avec validation des dépendances et un événement d'audit.

## 6. Courses et défaillances à tester

- Révocation concurrente avec publication d'une nouvelle version : la transaction doit établir un ordre de commit unique ; si la révocation gagne, aucun nouvel accès n'est créé.
- Révocation pendant l'acquisition : l'acquisition est validée au commit ; si le grant est déjà révoqué, elle échoue. Une acquisition terminée avant la révocation reste historique.
- Double clic ou retry réseau sur publish : même clé d'idempotence, même résultat et même identifiant de publication.
- Deux checkpoints depuis le même parent : pas d'écrasement ; deux branches concurrentes ou conflit.
- Dépendance supprimée ou remplacée pendant la préparation d'un bundle : empreinte et version attendues sont revérifiées avant commit.
- Panne entre préparation et commit : état préparé invisible, récupérable ou abandonné.
- Participant hors ligne : il ne peut pas recevoir une version nouvelle sans grant actif et état de révocation suffisamment frais.
- Dérivation après révocation : vérifie que la version source est dans l'ensemble acquis, pas que le grant est encore actif.
- Publication publique d'un bundle contenant une dépendance privée : échec sauf inclusion explicite d'un instantané et validation de la permission de publier.
- Export d'un document converti : l'original et la provenance de conversion restent liés.
- Branche conversationnelle : le point de fork appartient bien à la lignée parente ; le snapshot du harness est exact.
- Changement de prompt ou workflow entre deux runs : chaque run conserve ses versions effectives et ne lit pas le pointeur mutable courant.

## 7. Événements d'audit

Événements minimaux, append-only ou équivalent :

ResourceCreated, WorkspaceOpened, VersionPrepared, VersionCommitted, BranchForked, VersionMerged, GrantIssued, VersionAcquired, GrantRevoked, BundlePrepared, BundleCommitted, BundleAborted, PrivateDerivationCreated, RepresentationDerived.

Chaque événement porte un identifiant, l'acteur, le temps, la ressource, la version et politique concernées, la causalité et la clé d'idempotence si applicable. Les secrets, prompts privés non nécessaires à l'audit et données sensibles ne sont pas copiés dans les journaux d'accès.

## 8. Propriétés de sûreté

- Aucun lecteur ne voit un bundle en état draft, validating ou prepared.
- Aucun grant révoqué ne produit une nouvelle acquisition.
- Toute acquisition est couverte par un grant valide au point de commit.
- Toute version publiée est immuable et possède une empreinte vérifiée.
- Toute dérivation historique référence une version acquise avant la révocation.
- Une dérivation n'hérite jamais automatiquement des grants.
- Les permissions effectives n'excèdent jamais les contraintes de tous les conteneurs parents.
- Une publication est tout-ou-rien du point de vue du manifeste visible.
- Une exécution est rattachée aux versions effectives réellement utilisées.

## 9. Périmètre du modèle TLC initial

Le modèle exécutable de cette première tranche borne l'espace d'états à une ressource, un destinataire, trois versions candidates et un bundle. Il vérifie la séparation snapshot/flux, l'acquisition avant révocation, l'absence d'acquisition après révocation, la dérivation limitée aux versions acquises et la visibilité tout-ou-rien du bundle, avec revalidation du grant au commit. Il ne prétend pas encore vérifier le calcul complet des ACL imbriquées personnelles/équipe/publiques, les multi-appareils, les forks de conversation, les versions de harness ni la résolution des conflits CRDT. Ces dimensions sont définies dans le modèle de domaine et feront l'objet de modèles finis dédiés avant leur implémentation.
