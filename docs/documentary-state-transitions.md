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


## 10. Routage des moteurs de groupe et disponibilité des pairs

### 10.1 Machines d'état indépendantes

**Proposition de moteur**

`proposed -> validating -> eligible -> active -> suspended/detached/revoked`

La disponibilité réseau n'est pas un statut de cette machine : un moteur peut être actif mais momentanément indisponible.

**Pair et capacité**

`disconnected <-> connected <-> synchronized`

La synchronisation est associée à un curseur/état observé et à une fraîcheur maximale. Un pair connecté mais trop en retard n'est pas éligible. La perte de synchronisation retire immédiatement le pair des nouveaux dispatchs.

**Demande d'exécution**

`created -> pending -> dispatching -> running -> completed`

Les échecs de tentative reviennent à pending si un candidat de repli existe. Si aucun candidat n'est éligible, l'état reste pending (waiting_for_engine) jusqu'à une modification de disponibilité/politique ou une annulation explicite. Une demande annulée n'avance jamais la conversation.

**Tentative de moteur**

`prepared -> dispatched -> accepted -> succeeded`

ou

`prepared/dispatched -> failed/expired/cancelled`

Chaque tentative a un identifiant idempotent. Une tentative acceptée ne peut pas être redémarrée comme si elle n'avait jamais existé ; sa fin est résolue avant de sélectionner un autre candidat, sauf protocole d'annulation explicite et preuve de non-publication.

### 10.2 Sélection ordonnée

Pour un run R et une tâche T, les candidats sont examinés dans l'ordre versionné du pool. Un candidat est éligible si toutes les conditions sont vraies au point de dispatch :

`eligible(e,R,T) = active(e) AND consent(e) AND grant(e,R,T) AND connected(peer(e)) AND fresh_sync(peer(e)) AND reachable(endpoint(e)) AND supports(e,T) AND policy_allows(e,R,T)`

Le routeur sélectionne le premier candidat éligible. Les contrôles et les tentatives sont journalisés. Une erreur de disponibilité ou un refus avant acceptation conduit au candidat suivant. Un échec après acceptation reste un échec d'exécution du run ; le repli est permis seulement après avoir clôturé la tentative et vérifié qu'elle n'a pas déjà publié un résultat principal.

### 10.3 Comportement si tous les pairs sont indisponibles

- Conserver le run en attente avec son identifiant, son entrée/version source et la version de politique attendue.
- Ne pas avancer le curseur principal de la conversation.
- Réessayer lors d'un signal de reconnexion/resynchronisation, avec temporisation et limite de tentatives de contrôle ; éviter une boucle active.
- Permettre l'annulation idempotente.
- Permettre à un membre autorisé de modifier l'ordre des candidats ou de brancher un autre moteur ; la modification produit une nouvelle version du pool et ne change pas la demande historique sans décision explicite de replanification.
- Ne jamais envoyer les données à un moteur non déclaré dans le pool ou non autorisé par le groupe.

L'interface explique « en attente d'un moteur disponible » et indique si le pair est hors ligne, désynchronisé, révoqué, non compatible ou refusé par la politique. Elle ne présente pas une erreur réseau comme une réponse du modèle.

### 10.4 Transfert entre propriétaires

A peut fournir le moteur initial. B peut ensuite proposer le sien. L'activation de celui de B crée une nouvelle version du pool et peut le placer en tête de la liste de repli pour les runs suivants. Les runs antérieurs conservent leur moteur d'origine. Le retrait du moteur A n'interrompt pas rétroactivement une exécution déjà acceptée ; il empêche les dispatchs futurs.

### 10.5 Parallélisme et branches

La séquence principale applique une règle single-flight : un seul run peut réserver et faire avancer sa tête à la fois. Une demande de calcul concurrente doit créer une branche avec parent et point de fork exacts. Son exécution ne change ni l'état ni le curseur de la branche principale. Les branches peuvent utiliser des pools différents. Une fusion exige une commande distincte, des droits et un nouveau checkpoint.

### 10.6 Événements de trace

Événements append-only minimaux :

`EngineProposed, EngineValidated, EngineActivated, EngineDetached, EngineRevoked, PeerAvailabilityObserved, PeerSyncFreshnessChanged, InferenceRunQueued, EngineCandidateRejected, EngineAttemptDispatched, EngineAttemptAccepted, EngineAttemptFailed, EngineFallbackSelected, InferenceStepCompleted, InferenceRunCompleted, InferenceRunCancelled, ConversationBranchForked`.

Une entrée de trace de sous-étape référence le run, la branche, le numéro d'étape, le propriétaire et pair exécutants, le moteur/fournisseur/modèle effectifs, la version de pool et de politique, l'empreinte des entrées/sorties, le statut, les horodatages et la causalité. Aucun secret d'accès n'est stocké dans la trace.

## 11. Courses et défaillances spécifiques à l'inférence

- A se déconnecte entre l'observation de disponibilité et le dispatch : le bail court/handshake échoue, tentative journalisée, B est essayé.
- A se déconnecte après acceptation : la tentative est clôturée comme échouée/expirée ; le routeur ne relance pas aveuglément une opération qui pourrait avoir produit une sortie.
- A est révoqué pendant une demande en attente : A n'est plus candidat ; les autres candidats autorisés sont évalués.
- A est révoqué pendant une exécution acceptée : aucun nouveau dispatch vers A ; la tentative en cours suit sa règle de clôture/annulation, et sa trace est conservée.
- Le pair est connecté mais non synchronisé ou son état de révocation est trop ancien : il est inéligible.
- B est activé pendant un run sur A : le run en cours conserve A ; B ne peut être sélectionné qu'au run suivant.
- Deux demandes tentent de faire avancer la tête principale : un seul compare-and-swap gagne ; l'autre reste en conflit/en attente ou doit être forkée.
- Deux tentatives de repli reçoivent une réponse tardive : une seule tentative peut committer le résultat du run ; les autres sorties tardives sont conservées comme événements de tentative mais ne deviennent pas un message principal.
- Un run de branche termine pendant un run principal : les deux traces restent rattachées à leurs branches ; aucune écriture de branche ne déplace la tête de l'autre.
- Une trace est reçue en double après reconnexion : la clé d'événement/run/attempt rend l'insertion idempotente.

## 12. Propriétés à vérifier avant implémentation

Le modèle TLA+ `InferenceBroker` vérifie sur un espace fini la sélection ordonnée, le repli après indisponibilité, l'attente sans moteur, l'absence de progression principale sans résultat, la single-flight de la séquence principale, l'isolation d'un run de branche et la présence du moteur effectif dans la trace. Ce modèle est volontairement distinct du modèle de cycle de vie documentaire ; les deux doivent passer avant toute implémentation de ces transitions.


## 13. Versionnement du harnais et liaison produit

Le harnais est le contrat exécutable partagé du produit. Une version est un graphe immuable : étapes, ordre, conditions, moteurs/capacités, règles de routage et de repli, outils, prompts, paramètres, algorithmes additionnels et schémas d'entrée/sortie. Les composants sont épinglés par version et empreinte. Les credentials restent hors du manifeste partagé.

Le produit référence un `HarnessRelease` exact. La publication du produit publie atomiquement ce harnais et les dépendances autorisées dans un manifeste ; les ressources métier et l'interface sont des extensions référencées. Les exécutions référencent la version exacte du harnais. Chaque événement de trace répète cette référence et consigne la résolution runtime effective (pair, moteur, fournisseur, modèle, algorithme et paramètres de l'étape).

Une mise à jour du harnais crée une nouvelle version. Un run déjà commencé reste attaché à son instantané initial. Le partage d'un harnais n'expose pas les secrets du fournisseur ni ne donne accès aux espaces privés des propriétaires de moteurs.


## 14. Vérification du gel de harnais pendant un run

Le modèle fini `spec/HarnessPinning.tla` complète le broker. Il distingue le pointeur de harnais courant du produit (`currentHarness`) et la référence immuable épinglée au démarrage de chaque run (`pinnedHarness`). La publication d'une nouvelle version déplace uniquement le pointeur courant : elle ne modifie aucun run déjà démarré.

Le modèle vérifie notamment :

- qu'un run démarré possède une version de harnais épinglée ;
- qu'un run terminé trace la même version, la même empreinte et le même bundle algorithmique que ceux épinglés au démarrage ;
- que les métadonnées de chaque événement de trace sont cohérentes avec la version de harnais qu'il référence ;
- qu'une branche épingle le harnais courant au moment de son propre démarrage, indépendamment de la version utilisée par un run principal antérieur.

Ce modèle fini couvre deux versions de harnais et deux exécutions (principale et branche). Il vérifie la non-rétroactivité de la publication ; il ne modélise pas encore la validation cryptographique des composants, la résolution de dépendances, les conflits de publication concurrente ni la révocation d'une dépendance en cours d'exécution.


## 15. Publication atomique et fermeture de dépendances d'un harnais

Le modèle `spec/HarnessBundle.tla` vérifie la publication d'un harnais dont les dépendances peuvent être embarquées ou rester externes sous grant indépendant.

Cycle de publication :

1. **Resolve** : résoudre chaque alias et chaque référence mutable vers une identité, une version et une empreinte exactes.
2. **Close** : calculer la fermeture transitive des dépendances du graphe racine.
3. **Classify** : classer chaque dépendance en embarquée (redistribution autorisée) ou externe (grant indépendant du destinataire).
4. **Prepare** : construire un manifeste candidat invisible, qui énumère la fermeture complète et les deux catégories.
5. **Revalidate** : au commit, revérifier empreintes, existence, versions et autorisations ; toute modification depuis Prepare invalide la préparation.
6. **Commit** : rendre le manifeste et son grant visibles atomiquement, ou ne rien publier.
7. **Revoke** : si une dépendance externe est révoquée, bloquer les nouveaux runs de ce release sans modifier le manifeste historique.

Le modèle fini vérifie les invariants suivants : fermeture complète, absence d'inclusion d'un composant non partageable, preuve qu'une dépendance externe était autorisée à la publication, blocage après révocation et absence de substitution silencieuse. Les références externes restent identifiées dans le manifeste même lorsque le release devient bloqué.

Limites de cette tranche : le modèle ne vérifie pas encore les signatures et attestations cryptographiques, les licences multi-juridictions, les mises à jour concurrentes de plusieurs composants, la disponibilité/réplication des blobs, ni la migration contrôlée d'un release vers une nouvelle fermeture. Ces sujets doivent être ajoutés avant de considérer la publication de harnais comme entièrement spécifiée.


Le cycle comprend maintenant une étape **Validate** explicite entre Prepare et Commit. La validation vérifie la fermeture complète, le classement des composants et les grants externes. Si un grant requis est révoqué après validation mais avant le commit, le rapport devient `stale` et le commit est interdit ; il faut revalider après correction ou abandonner la préparation. Le modèle TLC vérifie qu'aucun release publié ne provient d'une préparation non validée.
