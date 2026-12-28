# Adaptateur Yjs pour les documents à blocs

Cette tranche fournit un adaptateur de données entre le modèle canonique `paillasse/blocks` et un `Y.Doc`. Elle ne change ni le format des documents personnels, ni le stockage IndexedDB, ni les grants de projet.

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
- Un adaptateur de commentaires Yjs séparé stocke désormais les fils et réponses dans une map partagée. Les ancres utilisent des positions relatives Yjs encodées, et non des décalages UTF-16 figés. Les commentaires suivent les insertions avant ou aux limites de la sélection ; un bloc supprimé laisse le fil visible avec une ancre orpheline.
- L'adaptateur ne crée pas de connexion réseau, n'autorise aucun pair et ne persiste aucune mise à jour lui-même. Il doit être utilisé avec les frontières de collaboration pAIllasse existantes : grants signés, politique d'accès et transport partagé.

## Validation

Les tests créent deux `Y.Doc` indépendants, échangent leurs mises à jour et vérifient la convergence des insertions de blocs, des modifications textuelles concurrentes, des attributs, des cellules de tableau, des déplacements et des suppressions. Les tests de commentaires vérifient également le suivi des ancres relatives, la convergence des réponses, la résolution et la conservation des fils orphelins.

Cette tranche est un socle testable ; elle n'active pas encore la coédition dans l'interface utilisateur.


## Session collaborative

`openCollaborativeBlockDocumentSession()` compose désormais les frontières existantes :

1. ouvre le document Yjs et restaure son journal append-only IndexedDB, isolé par produit/projet/ressource ;
2. construit les adaptateurs de blocs et de commentaires sur le même `Y.Doc` ;
3. crée le hub de synchronisation WebRTC avec refus par défaut ;
4. expose une surface d'écriture ou de lecture seule selon le résultat d'autorisation locale fourni par l'appelant ;
5. exige une fonction `authorizePeer` pour chaque canal distant.

Le résultat `verifiedLocalAccess` doit provenir de la vérification locale de l'identité et du grant signé. `authorizePeer` doit vérifier la preuve d'identité de session, le grant signé, le sujet, les permissions et les révocations avec la politique de projet. La session ne prend jamais les permissions depuis un contrôle d'interface.

La fermeture vide le journal avant de détruire le document Yjs et ferme les canaux du hub. Cette composition est testée avec IndexedDB, mais elle n'est pas encore appelée par une interface de projet ; le parcours d'invitation et de négociation des pairs reste à connecter.


## Salle documentaire WebRTC

`openCollaborativeBlockDocumentRoom()` relie maintenant la session précédente au maillage WebRTC existant :

- la session Nostr chiffrée est fournie par l'appelant à partir d'une invitation validée ;
- chaque pair distant est autorisé par la politique fournie au maillage, avec sa preuve d'identité de session et son grant signé ;
- seul le callback `onDataChannel` du maillage, après autorisation, peut attacher le canal au hub Yjs ;
- le résultat d'autorisation vérifié est transmis à la frontière interne du hub, sans exposer de méthode publique d'attachement de canal ;
- la fermeture du maillage détache les pairs, puis vide le journal local et ferme la session documentaire.

Le test de salle utilise deux bases IndexedDB, deux sessions de signalisation simulées et des canaux de données simulés. Il vérifie la découverte/négociation, la synchronisation du document initial, la propagation d'un changement de titre et d'un commentaire, puis la fermeture d'un pair.

À cette étape historique, le parcours d'invitation restait sous la responsabilité de l'appelant. Les PR #42 à #44 ont depuis raccordé l'écran Projet, le catalogue documentaire, la gestion des membres et l'éditeur collaboratif ; voir les sections suivantes.


## Espace Projet : première intégration

La branche `feat/project-space-mvp` ajoute une première expérience de projet au-dessus des stores existants :

- création d'un projet local avec identité propriétaire cryptographique ;
- rôles initiaux propriétaire, éditeur et lecteur ;
- invitation adressée à une clé publique participante connue ;
- grant signé par l'identité propriétaire et lié à cette clé ;
- acceptation locale uniquement si le grant cible l'identité participante courante ;
- secret de rendez-vous Nostr conservé dans le fragment du lien et transmis dans le paquet, jamais persisté dans IndexedDB ;
- ouverture d'une salle documentaire WebRTC avec le contrôle d'accès projet existant ;
- édition partagée du document principal et commentaires ancrés, réponses et résolution.

Le paquet de partage contient un lien d'invitation et le grant signé. Le propriétaire doit obtenir la clé publique du participant par un canal qu'il contrôle. Plusieurs grants individuels peuvent réutiliser le même secret de salle éphémère : les membres autorisés rejoignent ainsi le même rendez-vous WebRTC, sans transformer le lien de signalisation en droit d'accès. Le secret reste uniquement en mémoire et dans les fragments des paquets transmis.

### Limites de l'expérience actuelle

- Le secret de rendez-vous n'est pas conservé localement : après fermeture/rechargement, un participant doit recevoir un nouveau paquet d'invitation.
- Les relais WSS sont configurés à la création du projet.
- La révocation bloque les nouvelles connexions. Une révocation déclenchée depuis un autre appareil ne force pas encore la fermeture instantanée des salles distantes déjà ouvertes.
- La politique de rôles initiale est un preset de démarrage, pas une politique universelle du socle.

Les données des documents personnels ne sont ni déplacées ni converties. Les projets réutilisent les stores `projects`, `operations` et `documents` déjà présents.


## Gouvernance des membres

L'espace Projet peut désormais lister les grants signés d'un projet et leur état (actif, expiré, révoqué ou invalide). Seule l'identité propriétaire locale peut consulter cette liste ou révoquer un grant. La révocation est un nouvel événement signé, append-only et idempotent : répéter la commande retrouve la révocation existante au lieu de créer une série d'événements contradictoires.

Les autorisations distantes continuent de vérifier la signature du grant et l'ensemble des révocations avant d'accepter un pair. L'interface ferme la salle locale avant d'ouvrir la gestion des membres : les canaux actifs depuis cet appareil sont donc coupés, puis la révocation empêche les reconnexions. Une révocation déclenchée hors de cette interface ne pousse pas encore une fermeture distante en temps réel.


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
