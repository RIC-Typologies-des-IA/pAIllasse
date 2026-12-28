# Adaptateur Yjs pour les documents à blocs

Cette tranche fournit un adaptateur de données entre le modèle canonique `paillasse/blocks` et un `Y.Doc`. Elle ne change ni le format des documents personnels, ni le stockage IndexedDB, ni les grants de projet. L'initialisation du document partagé doit être effectuée par un seul créateur autorisé ; les autres participants attendent la synchronisation initiale, puis vérifient l'identité avec `snapshot()`. Yjs ne fournit pas de transaction distribuée permettant à deux créateurs concurrents de choisir atomiquement un document initial.

## Modèle partagé

Le document Yjs utilise des espaces de noms dédiés :

- `paillasse.block-document.meta.v1` : identité, schéma et titre ;
- `paillasse.block-document.order.v1` : ordre des identifiants de blocs ;
- `paillasse.block-document.blocks.v1` : blocs par identifiant stable ;
- `paillasse.block-document.versions.v1` : compteur par client Yjs.

Chaque bloc est une `Y.Map` avec un type et une map d'attributs. Les textes de blocs et les cellules de tableaux sont des `Y.Text`. Les lignes et l'ordre du tableau sont des `Y.Array`.

## API

`createYjsBlockDocumentAdapter(doc)` expose :

- `initialize(document)` : initialisation non destructive et idempotente ;
- `snapshot()` : reconstruction et validation d'un document canonique ;
- `setTitle()`, `insertBlock()`, `moveBlock()`, `deleteBlock()` ;
- `updateBlockText()` et `replaceBlockText()` ;
- `setBlockAttribute()` et `updateTableCell()` ;
- `observe(listener)` : observation des changements locaux et distants, avec fonction de désabonnement.

Les commandes sont granulaires. L'adaptateur n'accepte volontairement pas une réécriture complète du document après chaque frappe : les opérations textuelles sont appliquées aux `Y.Text` pour laisser Yjs fusionner les modifications concurrentes.

La révision du snapshot est la somme des compteurs de transactions par client Yjs. Elle sert à exposer une progression collaborative, pas à remplacer un contrôle d'accès ou une comparaison optimiste de stockage.

## Concurrence et limites

- Des insertions concurrentes à la même position convergent grâce à `Y.Array`. Le snapshot élimine les identifiants de bloc dupliqués éventuels dans l'ordre partagé.
- Les modifications textuelles sont fusionnées au niveau caractère par `Y.Text`. Les conflits sur le même segment suivent les règles de résolution Yjs.
- Les attributs de même clé sont des valeurs `Y.Map` ; deux écritures concurrentes sur la même clé suivent la résolution Yjs de la map.
- Les cellules de tableaux sont des `Y.Text`, mais l'insertion/suppression concurrente de lignes ou de colonnes n'a pas encore d'API dédiée.
- Un adaptateur de commentaires Yjs séparé stocke les fils et réponses dans une map partagée. Les ancres utilisent des positions relatives Yjs encodées, et non des décalages UTF-16 figés. Les commentaires suivent les insertions avant ou aux limites de la sélection ; un bloc supprimé laisse le fil visible avec une ancre orpheline.
- L'adaptateur ne crée pas de connexion réseau, n'autorise aucun pair et ne persiste aucune mise à jour lui-même. Il doit être utilisé avec les frontières de collaboration pAIllasse existantes : grants signés, politique d'accès et transport partagé.

## Validation

Les tests créent deux `Y.Doc` indépendants, échangent leurs mises à jour et vérifient la convergence des insertions de blocs, des modifications textuelles concurrentes, des attributs, des cellules de tableau, des déplacements et des suppressions. Les tests de commentaires vérifient également le suivi des ancres relatives, la convergence des réponses, la résolution et la conservation des fils orphelins.

Cette tranche est un socle testable ; elle n'active pas encore la coédition dans l'interface utilisateur.


## Session collaborative persistante

`openCollaborativeBlockDocumentSession()` compose le document Yjs, les commentaires partagés, le journal d'opérations IndexedDB append-only et le hub de synchronisation.

- L'ouverture exige un résultat d'accès local vérifié ; sans permission `read`, elle échoue.
- Les méthodes d'écriture ne sont exposées que lorsque l'accès local inclut `write`.
- Chaque canal de données distant doit passer par le callback d'autorisation du hub ; l'attachement direct n'est pas exposé à l'appelant.
- Le journal est vidé avant la fermeture du document Yjs.
- La fermeture coupe d'abord les canaux distants, puis persiste l'état final ; elle est idempotente et les opérations sur une session fermée sont refusées.
- En cas d'échec transitoire de persistance, une nouvelle tentative de fermeture est possible sans rouvrir les mutations.

La vérification cryptographique des grants, de l'identité, du sujet, des permissions et des révocations appartient à l'adaptateur d'accès du projet. La session générique ne reçoit que le résultat vérifié.


## Salle documentaire WebRTC

`openCollaborativeBlockDocumentRoom()` relie la session persistante au maillage WebRTC existant.

- Le rendez-vous Nostr chiffré est fourni par l'appelant à partir d'une invitation validée.
- Chaque pair distant est autorisé par la politique du projet avant que son RTCDataChannel soit attaché au hub Yjs.
- La salle expose l'état des pairs et les transitions de connexion ; la présence est informative et ne confère aucun droit.
- La fermeture coupe le maillage, ferme la session de signalisation, vide le journal local puis ferme la session documentaire.
- La fermeture est idempotente et les opérations sur une salle fermée sont refusées.

L'appelant reste responsable de valider l'invitation, de construire la session Nostr et de fournir les paramètres ICE, les preuves d'identité et les grants. Aucun écran de projet n'est activé par cette couche.


## Espace Projet : première intégration

Cette tranche ajoute une première expérience de projet au-dessus des stores existants :

- création d'un projet local avec identité propriétaire cryptographique ;
- rôles initiaux propriétaire, éditeur et lecteur ;
- invitation adressée à une clé publique participante connue ;
- grant signé par l'identité propriétaire et lié à cette clé ;
- acceptation locale uniquement si le grant cible l'identité participante courante ;
- secret de rendez-vous Nostr conservé dans le fragment du lien et transmis dans le paquet, jamais persisté dans IndexedDB ;
- ouverture d'une salle documentaire WebRTC avec le contrôle d'accès projet existant ;
- édition partagée du document principal et commentaires ancrés, réponses et résolution.

Le paquet de partage contient un lien d'invitation et le grant signé. Le propriétaire doit obtenir la clé publique du participant par un canal qu'il contrôle. Ce choix évite de confondre possession du lien de signalisation et appartenance au projet.

### Limites assumées de cette première tranche

- Un document principal par projet ; la bibliothèque multi-documents et les métadonnées de documents seront une tranche distincte.
- Pas encore d'annuaire distant de membres, de révocation depuis l'interface ni de renouvellement automatique des invitations.
- Un participant doit recevoir une nouvelle invitation pour rouvrir une salle après fermeture/rechargement ; le secret de rendez-vous n'est pas conservé localement.
- Les relais WSS sont configurés à la création du projet.
- L'interface de document est volontairement simple ; tableaux et blocs riches seront raccordés ensuite.
- La politique de rôles initiale est un preset de démarrage, pas une politique universelle du socle. À la frontière du moteur de synchronisation, les permissions métier sont réduites aux droits génériques `read` et `write`.

Les données des documents personnels ne sont ni déplacées ni converties. Les projets réutilisent les stores `projects`, `operations` et `documents` déjà présents.


## Gouvernance des membres

L'espace Projet peut lister les grants signés avec leur état (actif, expiré, révoqué ou invalide). Seule l'identité propriétaire locale peut consulter cette liste ou révoquer un grant. La révocation est un nouvel événement signé, append-only et idempotent : répéter la commande retrouve la révocation existante au lieu de créer une série d'événements contradictoires.

Les autorisations distantes vérifient la signature du grant et l'ensemble des révocations avant d'accepter un pair. La révocation empêche les reconnexions ; elle ne pousse pas encore une fermeture distante en temps réel à un participant déjà connecté depuis un autre appareil.


## Bibliothèque documentaire de projet

Chaque projet possède un catalogue Yjs partagé, stocké dans une ressource collaborative distincte nommée project-catalog. Les entrées du catalogue sont des blocs à identifiants stables qui portent un identifiant de ressource documentaire, un titre et un état. Le contenu de chaque document reste dans sa propre ressource collaborative append-only. Le catalogue et le contenu ne partagent donc ni le même flux d'opérations ni la même révision.

Le premier accès propriétaire initialise le catalogue avec une entrée vers le document historique main-document. Cette initialisation est additive : elle ne réécrit pas le document existant. Les projets déjà créés sont pris en charge sans migration du contenu. Les participants non propriétaires attendent la synchronisation du catalogue ; ils ne fabriquent pas de catalogue local divergent.

La création d'un document ajoute une entrée au catalogue et initialise une ressource dédiée. Les titres sont modifiables depuis le catalogue. L'archivage retire l'entrée de la bibliothèque sans effacer le journal append-only du document : la suppression physique et la purge des historiques ne sont pas proposées.

## Présence et éditeur riche

La salle expose les états de présence issus du maillage WebRTC : pairs autorisés, connexions en cours et canaux connectés. Cette présence est éphémère et n'accorde aucun droit. Les autorisations continuent de venir des grants signés.

L'éditeur de projet rend éditables les blocs paragraphe, titre, citation, code, liste, séparateur et tableau. Les cellules de tableaux sont des Y.Text ; l'ajout et la suppression de lignes/colonnes utilisent des opérations Yjs granulaires. Les opérations de suppression préservent au minimum deux lignes et une colonne afin de garder un tableau valide. Les modifications de texte sont appliquées aux structures partagées, sans remplacement de snapshot complet.


### Structure CRDT des tableaux

Les colonnes ont des identifiants stables propres à chaque insertion ; chaque ligne est une map de cellules indexée par ces identifiants. Le snapshot reconstruit les cellules dans l'ordre partagé des colonnes et traite une cellule absente comme vide. Ainsi, l'insertion concurrente d'une ligne et d'une colonne ne produit pas de lignes de largeur différente. Les tests échangent les mises à jour de deux répliques après ces opérations concurrentes.

La suppression vérifie localement qu'il reste au moins deux lignes et une colonne. Cette borne n'est pas un verrou distribué : deux suppressions concurrentes depuis des répliques distinctes peuvent encore franchir ensemble la borne. Une garantie globale stricte nécessitera une politique d'arbitrage sérialisée ou une réparation déterministe ; elle n'est pas revendiquée par cette tranche.
