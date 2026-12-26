# Contrat de présentation collaborative

Statut : le moteur de session, l'intégration aux vrais espaces Chat/Documents, le suivi volontaire entre onglets de même origine, la co-présentation et le transfert de main sont intégrés (PR #30, #38 et #41). Le transport multi-appareils, l'autorisation signée des présentateurs et la résilience réseau restent à faire. Les primitives de collaboration (identité, autorisation, signalisation Nostr, transport WebRTC et synchronisation Yjs) existent déjà et restent séparées du moteur de présentation.

## Objectifs

La présentation est une expérience de navigation partagée, distincte de l'édition collaborative des contenus.

Elle doit permettre :
- à un participant de présenter son interface aux autres ;
- à chaque participant de choisir de suivre ou non ;
- à un suiveur de quitter le suivi et de le reprendre sans nouvelle invitation ;
- au présentateur de transférer la présentation à un autre participant sans perdre le contexte ;
- à plusieurs présentateurs autorisés de piloter simultanément la même présentation ;
- à tous les suiveurs actifs de converger vers le même état de présentation.

Le suivi ne modifie jamais les préférences personnelles et ne confère aucun droit d'accès supplémentaire.

## Vocabulaire et responsabilités

- **Session de présentation** : contexte éphémère partagé au sein d'un projet/espace collaboratif.
- **Présentateur** : participant autorisé à émettre des commandes de navigation.
- **Suiveur** : participant qui a choisi d'appliquer l'état de présentation à son interface.
- **Participant autonome** : participant qui ne suit pas la présentation ; son interface reste indépendante.
- **Autorité de séquencement** : participant technique chargé d'attribuer un ordre unique aux commandes acceptées. Ce rôle n'accorde aucun droit de lecture ou d'écriture sur les documents.
- **État de présentation** : destination, vue, ressource, navigation et options de synchronisation nécessaires à la reconstruction de l'interface présentée.

La politique produit décide quels participants peuvent devenir présentateurs. Le socle applique cette politique, sans imposer de rôles métier universels.

## Expérience utilisateur

### Suivre et quitter

1. Un participant démarre une session de présentation.
2. Les autres reçoivent une annonce et peuvent choisir « Suivre » ou « Ignorer ».
3. Un suiveur peut quitter à tout moment. Son état d'interface personnel est restauré.
4. Il peut reprendre le suivi de la session active ; il reçoit alors l'état courant complet, puis les commandes suivantes.
5. La fin de session arrête le suivi et restaure les interfaces personnelles.

Le suivi du scroll et des sélections fines doit être configurable : ces signaux peuvent être trop intrusifs ou trop fréquents. La synchronisation de la destination et de la vue reste le comportement de base.

### Transférer la présentation

Le présentateur choisit un participant et lui transfère la main. Le transfert :
- est une transition atomique de l'autorité de présentation ;
- conserve l'état courant et le numéro de séquence ;
- augmente l'époque d'autorité (*epoch*) afin de rendre obsolètes les commandes tardives de l'ancien présentateur si ses droits ont été retirés ;
- notifie tous les participants ;
- ne force pas les suiveurs à quitter puis rejoindre la session.

Le participant qui reçoit la main reprend depuis l'état courant. Il peut ensuite naviguer normalement.

### Présentation collective

Une session peut compter plusieurs présentateurs actifs. Chacun peut émettre les commandes autorisées. Tous les suiveurs actifs appliquent le même journal ordonné de commandes, quelle que soit leur provenance.

L'interface doit rendre visibles les présentateurs actifs et identifier l'auteur de la dernière commande. La révocation d'un présentateur prend effet à une frontière de séquence explicite.

## Modèle de données logique

Ces objets sont éphémères et ne doivent pas être ajoutés aux documents métier ni aux préférences personnelles.

```ts
type PresentationSession = {
  sessionId: string;
  projectId: string;
  epoch: number;
  sequence: number;
  status: "active" | "ended";
  coordinatorId: string;
  presenters: string[];
  state: PresentationState;
};

type PresentationState = {
  route: string;
  resourceId?: string;
  viewId?: string;
  anchor?: string;
  scroll?: { x: number; y: number };
  selection?: { start: number; end: number };
  options: {
    synchronizeScroll: boolean;
    synchronizeSelection: boolean;
  };
};

type PresentationCommand = {
  sessionId: string;
  epoch: number;
  commandId: string;
  actorId: string;
  sequence: number;
  kind: string;
  payload: unknown;
};
```

Le schéma de commande doit être discriminé et versionné dans l'implémentation réelle ; `payload: unknown` ci-dessus représente uniquement le point d'extension du contrat. Les commandes de navigation doivent être validées contre une liste de types connus et des ressources autorisées.

## Ordonnancement et concurrence

Une présentation collective ne doit pas appliquer les commandes selon leur simple ordre d'arrivée réseau : deux pairs peuvent recevoir des messages dans des ordres différents.

Décision proposée : l'autorité de séquencement attribue un numéro strictement croissant à chaque commande acceptée. Une commande est appliquée si et seulement si :
- la session est active ;
- son époque correspond à l'époque courante ;
- son auteur est présent dans la liste des présentateurs ;
- son type et sa cible sont valides ;
- son numéro est le suivant dans le journal.

Les commandes concurrentes sont sérialisées par cette autorité. Une commande arrivée en retard est mise en attente ou rejetée si sa base est devenue obsolète ; elle n'est jamais appliquée silencieusement dans un ordre local divergent. Les commandes relatives (par exemple « page suivante ») doivent être évaluées par l'autorité au moment de leur séquencement, et non pré-calculées sur l'état local d'un présentateur.

L'autorité de séquencement est distincte du présentateur : transférer la présentation ne transfère donc pas nécessairement le séquencement. Dans la première version, le participant qui crée la session en est l'autorité. Si cette autorité disparaît, la session se met en pause plutôt que de laisser plusieurs pairs s'autoproclamer séquenceurs. Une reprise ou un transfert explicite d'autorité ouvre une nouvelle époque et repart du dernier état confirmé. Cette limite évite de prétendre fournir un consensus distribué que le maillage P2P ne garantit pas en cas de partition réseau.

## Flux principaux

### Démarrage

1. L'initiateur vérifie ses droits et crée la session avec un état initial.
2. La session est annoncée via le canal de présence/signalisations.
3. Les participants reçoivent l'annonce ; leur choix de suivre reste local.
4. Un suiveur récupère l'instantané courant et son numéro de séquence avant d'appliquer les commandes suivantes.

### Commande

1. Le présentateur envoie une intention de commande à l'autorité.
2. L'autorité authentifie l'émetteur, vérifie son rôle, valide la cible et attribue le prochain numéro.
3. Elle diffuse la commande acceptée et le nouvel état/version.
4. Les suiveurs appliquent la commande dans l'ordre ; un suiveur en retard demande un instantané de resynchronisation.

### Transfert de main

1. Le présentateur courant propose le transfert à un participant autorisé.
2. Le destinataire accepte.
3. L'autorité confirme la transition, incrémente l'époque et met à jour la liste des présentateurs.
4. Les commandes de l'époque précédente qui n'ont pas été confirmées sont rejetées.
5. L'état de présentation et la séquence confirmés sont conservés.

### Ajout ou retrait d'un co-présentateur

La modification de la liste des présentateurs est une commande de contrôle séquencée. L'ajout nécessite l'acceptation du participant concerné ; le retrait invalide immédiatement ses commandes non confirmées à partir de la nouvelle séquence/époque.

## Architecture et frontières

- **Présence / signalisation** : annonce des sessions, participants et changements de statut.
- **Transport WebRTC** : acheminement des commandes, accusés, instantanés et demandes de resynchronisation.
- **Moteur de présentation** : autorisations de présentation, séquencement, transitions, état courant et reprise.
- **Adaptateur UI** : transforme l'état présenté en navigation locale sans écraser les préférences personnelles.
- **Yjs** : reste responsable de la synchronisation des contenus éditables ; il ne devient pas le moteur de navigation de l'interface.
- **Politique d'accès** : reste l'autorité pour l'accès aux ressources. Le moteur de présentation vérifie les droits à chaque destination et n'envoie pas de contenu privé par le seul fait de présenter une route.

Le protocole de présentation doit être indépendant de Nostr et WebRTC ; ces technologies restent des adaptateurs de transport.

## Préservation de l'interface personnelle

L'interface doit conserver un instantané local avant d'entrer en suivi : route, ressource, panneaux ouverts, positions et préférences utiles. Quitter le suivi restaure cet instantané. Reprendre le suivi remplace temporairement l'état affiché par le dernier état partagé, sans écraser l'instantané personnel.

Les préférences persistées existantes ne sont ni migrées ni réécrites par cette fonctionnalité.

## Sécurité et confidentialité

- Les messages de présentation sont authentifiés et limités à la session.
- L'autorisation de présenter est distincte des permissions de lecture/écriture des documents.
- Une route n'est jamais une preuve d'autorisation.
- Chaque suiveur vérifie localement l'accès à la ressource ciblée ; un participant non autorisé voit un état indisponible, jamais le contenu.
- Les commandes ont une taille maximale, une version de protocole et une validation stricte.
- Les sessions et leurs journaux sont éphémères dans la première version ; aucune préférence personnelle ou donnée métier existante n'est modifiée.
- Une déconnexion ne doit pas provoquer une prise de contrôle implicite.

## Alternatives examinées

### Un présentateur unique avec transfert

Simple et prévisible, mais ne permet pas la co-présentation demandée. Il est donc insuffisant comme modèle de domaine.

### Plusieurs présentateurs avec application « dernier message reçu »

Facile à implémenter, mais les pairs peuvent observer des ordres différents ; le résultat diverge selon la latence réseau. Rejeté.

### Plusieurs présentateurs avec séquencement explicite

Chaque commande acceptée reçoit un ordre commun, les transferts changent l'époque d'autorité et les suiveurs peuvent se resynchroniser depuis un instantané. C'est le modèle retenu. Il ajoute un rôle technique de séquencement, mais évite de faire dépendre la cohérence de l'ordre d'arrivée des paquets.

## État de réalisation

- [x] Moteur pur de session : participants, présentateurs, commandes séquencées, epochs, transfert de main et révocation d'un co-présentateur.
- [x] Adaptateur local de suiveur : capture, suivi, sortie et restauration de l'interface personnelle.
- [x] Tests unitaires du séquencement, du transfert, des permissions de présentation et de la restauration.
- [x] Banc d'essai interactif accessible depuis le chat. Il simule plusieurs participants dans une seule page.
- [ ] Protocole réseau de présentation versionné au-dessus de WebRTC, distinct de la synchronisation Yjs.
- [x] Intégration du suivi volontaire aux routes réelles Chat/Documents ; seules les routes d'espace sont diffusées, sans identifiant de conversation ou document privé. Le DOM local est conservé pendant le suivi.
- [x] Co-présentateurs acceptés, commandes relayées au séquenceur et transfert de main dans les espaces réels (transport inter-onglets uniquement).
- [ ] Transport multi-appareils sur WebRTC, autorisation signée des présentateurs et tests de résilience aux pertes, doublons, partitions et disparition du séquenceur.

## Plan de réalisation restant

1. Ajouter le protocole de messages versionné et le séquenceur sur le transport collaboratif existant.
2. Intégrer le suivi volontaire aux espaces de travail et aux routes réelles, avec sauvegarde/restauration de l'interface personnelle. (réalisé pour les onglets de même origine ; PR #38 et #41)
3. Ajouter le transport multi-appareils et tester retards, doublons, pertes, commandes concurrentes, révocations, changement d'époque, déconnexion du séquenceur et destinations interdites.

Aucune modification du schéma IndexedDB existant n'est requise pour ce modèle éphémère. Une éventuelle persistance ultérieure des enregistrements de présentation devra être une décision séparée et versionnée.
