# Modèle de capacités, de routage et de cycle de vie des gateways

## 1. Objet et frontière

Une gateway est une ressource réseau identifiée de manière stable, rattachée à une identité de machine et administrée par un propriétaire. Son URL n'est pas son identité : l'URL est un point d'accès qui peut changer, tandis que l'identité et l'historique de confiance doivent rester traçables.

Une gateway n'est pas un « serveur d'inférence ». C'est un fournisseur de capacités. Une même gateway peut en exposer plusieurs ; une capacité peut être fournie par plusieurs gateways. Un client peut être connecté simultanément à N gateways et sélectionner indépendamment un fournisseur par capacité.

Le modèle est infrastructurel. Il ne dépend d'aucune méthode métier particulière.

## 2. Catalogue extensible des capacités

Le modèle formel utilise un ensemble fini pour vérifier les transitions, mais le domaine de production doit utiliser des identifiants de capacité extensibles et versionnés. Il traite explicitement LLM et scoring comme des capacités à catalogue de modèles : les deux peuvent être sélectionnées simultanément et indépendamment, y compris sur des gateways différentes. Le jeu de capacités de référence est : Dans `GatewayFabric.tla`, TLC utilise un sous-ensemble représentatif borné (LLM, scoring) pour éviter une explosion combinatoire ; `GatewayNetwork.tla` couvre séparément TURN. Transcription et vérification de modèles relèvent des classes génériques de capacité et restent présentes dans le contrat de production ci-dessous.

| Capacité | Fonction |
|---|---|
| `llm-inference` | Inférence conversationnelle et génération |
| `audio-transcription` | Transcription audio |
| `scoring` | Scoring, y compris multilabel |
| `proof-assistant` | Assistance à la preuve |
| `model-verifier` | Vérification de modèles et propriétés |
| `peer-discovery` | Découverte et rendez-vous de pairs |
| `turn-relay` | Relais ICE/TURN pour établir ou maintenir les connexions WebRTC |
| `document-storage` | Stockage distant de documents, versions et blobs |

Le catalogue d'une capacité décrit au minimum : identifiant et version du contrat, opérations, schémas d'entrée/sortie, limites, formats, exigences de confidentialité, régions éventuelles, modèle de facturation/quotas, disponibilité, et politique de conservation. Une capacité ne doit jamais être inférée du seul fait qu'un endpoint répond.

Les capacités de découverte et TURN sont distinctes : le rendez-vous/découverte indique comment trouver un pair ; TURN relaie le trafic lorsque le chemin direct échoue. La présence de l'une n'implique pas l'autre. NOSTR peut être un mécanisme de découverte/signaling sans être assimilé à un serveur TURN.

## 3. Identité, confiance et accès

Identité de gateway, machine hôte, URL, connexion et capacité sont des objets distincts :

- `gatewayId` est globalement unique et dérivé ou certifié par l'identité de machine.
- `machineId` identifie l'installation/instance de machine selon le modèle d'identité existant. Le modèle TLA+ impose que deux références portant le même gatewayId ne puissent pas désigner deux machines distinctes ; les identifiants de gateway et de machine restent des champs séparés.
- `gatewayEndpointId` identifie un point d'accès, versionné et remplaçable.
- `capabilityId` + version identifie le contrat de service.
- `gatewayCapabilityId` identifie l'annonce d'une capacité donnée par une gateway.
- `grantId` porte l'autorisation accordée au client, à une identité, un projet ou une portée.

La découverte d'une annonce ne vaut ni confiance ni autorisation. Les étapes sont indépendantes : découverte, vérification cryptographique de la preuve machine, décision de confiance, établissement de la connexion, authentification de session, lecture du manifeste de capacités, validation du catalogue, puis autorisation explicite de chaque capacité. Le modèle formel distingue explicitement `registered`, `identityVerified`, `trusted`, `connected` et `authenticated` ; l'invariant impose `trusted ⊆ identityVerified ⊆ registered`. Le client peut connaître une gateway sans pouvoir l'utiliser.

Une même gateway peut exposer plusieurs capacités, chacune avec des grants et révocations indépendants. Révoquer le droit d'utiliser le scoring ne révoque pas automatiquement le stockage ou la découverte, sauf révocation globale de la gateway.

## 4. Connexion et disponibilité

La machine à états de connexion est orthogonale à la confiance et aux grants :

`discovered -> identity_verified -> trusted -> connecting -> connected -> authenticated`

Transitions possibles :
- `verify_identity` : registered vers identityVerified, après preuve machine valide ;
- `trust` : identityVerified vers trusted, après décision explicite ;
- `connect` : trusted vers connecting ;
- `connected` : transport établi, sans présumer l'authentification ;
- `authenticate` : session authentifiée ;
- `disconnect` : session et fraîcheur du catalogue invalidées ;
- `reconnect` : nouvelle connexion puis nouvelle authentification ;
- `refresh_catalog` : réannonce/actualisation des capacités et modèles ;
- `stale` : catalogue devenu trop ancien, donc inutilisable pour un nouveau dispatch.

La disponibilité n'est pas un booléen permanent. Elle résulte au minimum de l'identité vérifiée, de la connexion, de l'authentification, du grant actif, de la capacité annoncée, de la fraîcheur de son manifeste et, si nécessaire, de la présence du modèle sélectionné dans le catalogue courant.

Une déconnexion ne supprime pas la configuration ni l'historique. Elle suspend les nouveaux appels vers cette gateway. Les requêtes déjà acceptées ont leur propre cycle : elles peuvent terminer si le protocole le permet, ou être clôturées en échec/cancellation avec une trace. Elles ne sont jamais silencieusement rejouées sur un autre fournisseur.

## 5. Routage multi-gateway et accès direct

Le routage est une fonction indépendante par capacité. Exemples simultanés :

- LLM -> Gateway A ;
- scoring -> Gateway B ;
- transcription -> endpoint direct local ;
- proof-assistant -> Gateway C ;
- model-verifier -> Gateway C ;
- peer-discovery -> Gateway B ;
- TURN -> Gateway D ;
- document-storage -> Gateway E.

Le modèle permet plusieurs gateways offrant la même capacité, mais une route active est explicitement sélectionnée pour chaque capacité. La sélection est liée à une version de manifeste et, pour les services à catalogue, à un modèle exact. Le système ne substitue jamais implicitement un fournisseur, un modèle ou une gateway. Un fallback éventuel doit être une politique explicite du harnais, versionnée et visible dans la trace.

L'accès direct est un fournisseur de capacité distinct, pas une gateway déguisée. Les routes directes et gateways coexistent. « Direct » ne signifie pas nécessairement local : le endpoint direct peut être distant.

## 6. Modèles et catalogues

Les capacités qui exposent des modèles publient un catalogue versionné et horodaté. Le client sélectionne un identifiant exact dans le catalogue de la gateway choisie. Le dispatch vérifie que le modèle sélectionné appartient encore au catalogue frais de cette gateway et qu'il est autorisé pour le grant courant.

Un catalogue périmé, une suppression de modèle, un changement de version de contrat ou une révocation empêchent un nouveau dispatch. Le grant est attaché à la paire capacité/version de contrat : si le contrat change ou si la capacité disparaît du manifeste, l'ancien grant est invalidé et ne peut pas se réactiver lors d'une annonce ultérieure. Il faut un nouvel accord explicite. Un changement de catalogue de modèles sans changement de contrat ne révoque pas automatiquement le grant. Ils ne modifient pas rétroactivement les traces des exécutions antérieures. Les alias administrés peuvent être proposés à l'interface, mais la trace conserve l'identifiant résolu exact et la version de catalogue.

## 7. Stockage distant et révocation

Le stockage est une capacité optionnelle. L'absence de gateway de stockage ne bloque pas le fonctionnement local. Une route de stockage distante doit distinguer :
- dépôt de blobs et versions ;
- lecture/acquisition ;
- synchronisation de nouveautés ;
- cache local et politique d'éviction ;
- intégrité, chiffrement et réplication.

La révocation d'un grant de stockage interdit toute nouvelle acquisition, synchronisation ou publication selon la portée révoquée. Elle ne supprime pas les versions déjà acquises, leurs métadonnées ni les dérivations privées autorisées. Elle ne prétend pas effacer des copies déjà téléchargées. La même règle vaut pour toutes les capacités : les traces et résultats historiques restent régis par les droits historiques, tandis que les nouvelles opérations sont refusées.

## 8. Traces et provenance

Chaque opération conserve au minimum : capacité et version de contrat, route choisie, gatewayId, machineId, endpointId, identité propriétaire, grantId/version, catalogue/digest, modèle exact si applicable, horodatage, statut, durée, identifiant de requête idempotent et causalité. Aucun secret, jeton, cookie ou credential fournisseur n'est écrit dans la trace.

La trace épingle le fournisseur réellement utilisé. Modifier la route après le démarrage ne modifie pas une requête en cours. Une déconnexion ou révocation produit un événement explicite ; elle n'efface pas les événements précédents.

## 9. Scénarios de transition à vérifier

1. Plusieurs gateways connectées en parallèle, chacune fournissant un sous-ensemble de capacités.
2. Deux gateways fournissent le scoring ; la route sélectionne explicitement l'une, sans dédoublonnage par URL.
3. Une gateway est déconnectée : elle ne peut plus recevoir de nouveau dispatch ; les autres restent utilisables.
4. Reconnexion : l'authentification et le catalogue doivent être renouvelés avant réutilisation.
5. Le catalogue est périmé ou le modèle choisi a disparu : pas de dispatch.
6. Révocation d'une capacité : les autres capacités de la même gateway restent disponibles.
7. Révocation globale : aucune nouvelle capacité de cette gateway n'est utilisable.
8. Une requête déjà acceptée est terminée ou clôturée explicitement ; elle ne migre pas silencieusement.
9. Une version documentaire déjà acquise reste accessible après révocation du stockage ; une version nouvelle ne peut plus être acquise.
10. Un serveur TURN seul ne donne pas accès à l'inférence ; une gateway d'inférence seule ne fournit pas la découverte.
11. Une annonce non authentifiée ou non autorisée ne devient jamais une route disponible.
12. Une gateway change d'URL : son identité et ses traces antérieures restent stables ; le nouvel endpoint doit être vérifié.

## 10. Vérification formelle et limites

`spec/GatewayFabric.tla` vérifie un espace fini comprenant deux gateways, huit capacités, deux modèles et deux versions documentaires. Les invariants couvrent les frontières de confiance, l'indépendance des capacités, le routage multi-gateway, l'épinglage de route d'une requête, la révocation et la conservation des acquisitions historiques.

Ce modèle est une abstraction de transition et non une preuve de l'implémentation réseau. Il ne démontre pas la sécurité cryptographique de TLS, WebRTC, ICE/TURN, NOSTR ou du stockage ; il ne spécifie pas les algorithmes de sélection de pair, les quotas, la réplication multi-région, ni la concurrence de plusieurs requêtes. Ces aspects devront être modélisés ou testés dans les tranches correspondantes avant de revendiquer une garantie de production.


## Accès aux versions historiques après révocation

Le droit d'écrire ou de synchroniser de nouvelles versions via une capacité `document-storage` est distinct du droit de relire une version déjà acquise. `AcquireVersion` exige une route de stockage active, authentifiée et autorisée. En revanche, `ReadHistoricalVersion` exige seulement que la version ait été acquise avant la perte d'accès ; il ne dépend pas d'une gateway encore connectée, ni d'un grant encore actif. La révocation bloque donc les nouvelles publications et acquisitions, sans effacer ni rendre illisibles les versions déjà acquises. L'invariant `HistoricalReadsRequirePriorAcquisition` interdit de lire comme historique une version qui n'a jamais été acquise.


## Découverte de pairs et relais TURN

Les capacités peer-discovery et turn-relay sont indépendantes et peuvent être fournies par des gateways distinctes. La découverte ajoute une connaissance de pair avec une provenance ; elle ne crée pas une dépendance permanente au serveur qui l'a annoncée. Le modèle autorise également l'acceptation d'une invitation de pair hors bande (par exemple QR code ou échange direct), sans aucune gateway : le fonctionnement P2P ne dépend donc pas d'un service de découverte centralisé. Une fois les informations de pair obtenues, une liaison directe P2P peut être établie et doit survivre à la déconnexion ou à la révocation de la gateway de découverte.

Le relais TURN est différent : une allocation active dépend du service TURN qui la porte. La déconnexion de cette gateway ou la révocation de sa capacité turn-relay ferme les allocations qu'elle héberge. Elle n'efface ni les identités de pairs déjà découvertes, ni les liaisons directes qui peuvent continuer sans relais. Une autre gateway disposant de turn-relay peut fournir de nouvelles allocations, à condition d'être indépendamment authentifiée et autorisée.

Le modèle spec/GatewayNetwork.tla vérifie les transitions de confiance, connexion, authentification, annonce, grant, découverte, liaison directe, allocation/release TURN, déconnexion et révocation. Ses invariants et propriétés temporelles garantissent notamment qu'une allocation TURN active dépend toujours d'un grant actif, que la connaissance des pairs et les liaisons directes sont monotones malgré la perte d'une gateway et que la connectivité directe n'est pas subordonnée à la disponibilité d'un serveur. La découverte et le relais peuvent donc être routés vers des gateways différentes.


## Gateway personnelle et coffre de credentials

Une gateway peut être installée sur le poste de l'utilisateur et fonctionner exclusivement sur loopback. Elle devient alors le BFF local de la PWA : elle détient les clés amont, les injecte dans les appels vers les fournisseurs et ne renvoie au navigateur que les résultats et les métadonnées non secrètes. La PWA ne reçoit qu'une session éphémère limitée aux capacités approuvées.

Le coffre personnel est chiffré en AES-256-GCM, avec clé dérivée par scrypt et sel aléatoire. Le fichier est écrit atomiquement et protégé par des permissions POSIX restrictives. Le déverrouillage est explicite et un verrouillage automatique après inactivité est prévu. L'intégration native au trousseau du système reste à réaliser ; l'implémentation actuelle utilise une phrase secrète et ne prétend pas protéger un processus ou un compte OS déjà compromis.

L'appairage repose sur un code aléatoire à usage unique, à durée courte, lié à l'origine exacte de la PWA. La gateway émet ensuite un jeton de session en mémoire, lié à l'origine, à une liste de capacités et à une échéance. La PWA ne persiste pas ce jeton. L'expiration, le verrouillage, la révocation de session ou la révocation de l'origine empêchent les nouveaux appels.

La gateway loopback écoute sur une adresse IP littérale de loopback, par défaut 127.0.0.1. Elle vérifie strictement Host et Origin, refuse les wildcards CORS et les requêtes sans origine autorisée, n'utilise pas de cookies ambiants et désactive les redirections amont. Le bind sur le réseau local est un mode distinct qui exige TLS et une liste exacte d'hôtes autorisés. Le contrôle Local Network Access du navigateur est une défense additionnelle, pas un mécanisme d'authentification.

Les secrets fournisseurs sont référencés par un credentialRef interne. Les modèles publiés dans le manifeste sont des alias ; les endpoints, modèles amont et références de secrets sont exclusivement définis côté gateway. L'entrée du client ne peut pas fournir de clé, d'en-tête Authorization, de secretRef ou de destination amont. La rotation épingle les appels en cours à leur version ; la révocation bloque les nouveaux dispatchs et ferme explicitement les appels actifs, sans réécrire les traces ni les résultats historiques.

Le modèle spec/GatewayCredentialVault.tla couvre démarrage, déverrouillage/verrouillage, loopback/LAN, appairage, expiration et révocation des sessions/origines, provisionnement/rotation/révocation/réapprovisionnement des credentials, invocation et conservation des traces. Il vérifie notamment que les références de secrets ne passent jamais dans l'état navigateur, que les appels exigent une gateway déverrouillée et une session appairée, que le LAN exige TLS, et que les historiques d'audit sont monotones.

Le détail du protocole et de ses limites est dans docs/personal-gateway.md. La CLI permet désormais l'enrôlement de l'identité machine, l'import du certificat signé par l'identité participante et le démarrage du service personnel. Le PWA propose l'approbation de la demande, l'appairage par code à usage unique et l'autorisation explicite des capacités. La clé machine du serveur est conservée dans le coffre chiffré et relue à chaque preuve ; le trousseau natif du système et un installateur signé restent des travaux de distribution avant une diffusion grand public.


## Consentement explicite pour le mode direct

Le mode direct sans credential (par exemple un moteur local sans clé fournisseur) reste utilisable sans exposer de secret. En revanche, lorsqu'un profil direct possède un credentialRef, la clé est chargée par le contexte navigateur et doit être classée comme exposée au JavaScript de la PWA.

L'interface de configuration demande désormais une confirmation explicite avant la découverte des modèles ou l'enregistrement d'une clé. Les anciens profils sont conservés sans migration destructive ; leur première utilisation déclenche une confirmation, enregistrée dans le profil. Le refus annule l'appel avant le chargement du credential ; l'API de récupération elle-même refuse aussi un profil sans confirmation. Le consentement peut être révoqué depuis les paramètres du profil sans supprimer la clé. L'utilisateur peut ainsi continuer à utiliser un moteur direct, mais l'exposition n'est plus silencieuse.

Le modèle spec/GatewayCredentialExposure.tla distingue gateway, direct sans secret et direct avec secret. Il impose l'opt-in explicite pour le dernier mode, révoque ce consentement lors de la révocation du credential et conserve les traces historiques. Le mode gateway est le chemin prévu pour utiliser des clés fournisseurs sans les placer dans le navigateur.


### Sélection des modèles dans le modèle formel

LLM et scoring sont deux capacités à catalogue. Le choix du modèle est rattaché à la route gateway effectivement sélectionnée : il faut une gateway authentifiée, un grant actif, un manifeste frais et la présence de l'identifiant exact dans le catalogue de cette gateway. Changer de gateway ou repasser en direct invalide la sélection gateway précédente. Une actualisation du catalogue conserve le modèle s'il est toujours présent ; sinon elle remet la sélection à vide et impose un nouveau choix. Le modèle vérifie l'invariant `SelectedModelBelongsToRoutedGatewayCatalog`.


## Intégration de la découverte et de TURN dans WebRTC

Le module `browser/src/collaboration/gateway-network.js` relie maintenant le routeur de capacités au transport collaboratif existant. La session NOSTR peut être ouverte à partir de la capacité `peer-discovery`, qui fournit les URL WSS validées. Le mesh WebRTC peut, indépendamment, demander des credentials TURN temporaires juste avant de construire chaque `RTCPeerConnection`. Ces credentials restent en mémoire et ne sont pas sérialisés dans les documents ou les configurations persistantes. L'usage de TURN est opt-in : en son absence, le mesh continue à tenter les chemins ICE directs, ce qui préserve le fonctionnement pair-à-pair sans serveur relais.


## Service personnel, identité machine et appairage

Le service Node dispose maintenant de sa propre identité machine P-256. `gateway/src/machine-identity.mjs` produit une demande liée à un nonce et à une clé publique ; la PWA l'approuve avec la clé privée de l'identité participante, puis la gateway vérifie le certificat et signe les défis de découverte dans le format vérifié par le navigateur. La clé privée est stockée dans le coffre chiffré. Le test d'intégration exécute le service loopback et vérifie la preuve avec le vérificateur de la PWA.

La commande `npm run start -- <vault-file> <gateway-config.json>` démarre le serveur. Elle affiche un code d'appairage à usage unique ; le navigateur ne reçoit jamais les credentials des fournisseurs. Le panneau Gateways permet de coller la demande de liaison, d'approuver la machine, d'appairer le service, de sélectionner les modèles et d'autoriser chaque capacité. Les sessions sont conservées uniquement en mémoire dans la PWA. Elles sont renouvelées avant expiration par rotation du jeton, sans élargir les scopes ; une révocation ou une déconnexion bloque les appels futurs.

Le mode de déploiement par défaut est loopback HTTP sur `127.0.0.1`. Un bind LAN exige HTTPS, un certificat configuré et une liste d'origines/hôtes explicite. L'exemple `gateway/gateway.example.json` reste volontairement une configuration de démonstration à adapter avant usage.

## TURN géré par la gateway

La CLI sait maintenant configurer `turn-relay` avec un secret partagé coturn stocké dans le coffre chiffré. `gateway/src/coturn-rest-credentials.mjs` produit des identifiants REST temporaires, liés à l'identité participante, avec expiration bornée. Le client WebRTC peut les récupérer juste avant la création de chaque `RTCPeerConnection`. Les identifiants ICE ne sont pas persistés dans les documents ou la configuration PWA. La découverte NOSTR et TURN restent deux capacités indépendantes.


## Stockage documentaire par gateway

La capacité `document-storage` est maintenant disponible comme capacité indépendante du runtime personnel. Elle expose deux opérations, `store-object` et `read-object`, sur des objets adressés par leur digest SHA-256 et physiquement cloisonnés par projet, ressource et révision. Connaître le digest d'un autre document ne permet donc pas de lire son objet sous une ressource autorisée différente. Le stockage est immuable : un contenu déjà présent à cette adresse n'est jamais remplacé. Les identifiants projet, ressource et révision sont validés avant tout accès au système de fichiers.

L'adaptateur exige une politique `authorize` fournie par l'intégrateur et l'applique séparément à chaque lecture et écriture, avec l'identité authentifiée et le contexte projet/ressource/révision. Il ne propose aucune opération de suppression. Les octets sont opaques ; le modèle recommandé est de chiffrer côté client avant envoi afin que la gateway de stockage ne détienne pas les clés de déchiffrement. La PWA peut ainsi choisir cette gateway pour le stockage sans lui confier la logique métier documentaire.

Le modèle `spec/GatewayStorage.tla` couvre la confiance, la connexion, l'authentification, l'autorisation de stockage, le choix de la gateway, l'écriture et la publication d'une révision, l'acquisition d'une version, la déconnexion et la révocation. Il vérifie l'immutabilité des versions et la monotonie des ensembles de versions publiées, acquises et lues ainsi que de la trace d'écriture. Une révocation empêche les nouveaux accès au stockage ; elle n'efface ni les objets déjà stockés ni les versions déjà acquises et consultables historiquement.


### Adaptateur navigateur

`browser/src/gateways/document-storage.js` fournit `createGatewayDocumentStorage(router)`, avec `putVersion` et `getVersion`. Il calcule et vérifie le digest SHA-256 dans le navigateur, puis passe par le routeur multi-capacité : le stockage suit donc la route `document-storage` choisie et sa session gateway. L'adaptateur accepte des octets opaques ; le chiffrement applicatif doit être fait en amont si l'on veut garantir que le serveur ne puisse pas lire les documents. Le contrat actuel limite un objet à 5 Mio et ne gère pas encore le découpage en chunks ni le basculement automatique des dépôts documentaires IndexedDB existants. Ces derniers restent inchangés à ce stade.


### Snapshots collaboratifs de documents projet

La couche documentaire expose maintenant `publishCollaborativeDocumentSnapshot` et `restoreCollaborativeDocumentSnapshot` dans `browser/src/documents/gateway-snapshots.js`. La publication attend le flush de la salle Yjs, encode un état cohérent, puis écrit une révision immuable via la capacité `document-storage`. La restauration exige une référence explicite portant le même couple projet/ressource et vérifie le digest avant d'appliquer le snapshot. Le choix `persistLocally` permet de charger un snapshot sans l'ajouter au journal IndexedDB local. Le journal collaboratif local reste toutefois le comportement courant par défaut : le mode de fonctionnement entièrement distant et le stockage de la référence de snapshot dans le manifeste de projet sont les étapes d'intégration suivantes.


### Sélection entre plusieurs gateways dans l'interface

Le panneau Gateways permet maintenant de choisir explicitement, pour chaque capacité annoncée, quelle gateway connectée et autorisée doit recevoir les appels. Pour les capacités à catalogue, le modèle est sélectionné dans le catalogue exact de cette gateway. Le passage en mode direct reste une action distincte. Une gateway déconnectée, non authentifiée ou sans grant ne peut pas être sélectionnée pour un nouveau routage.


### Autorisation fine du stockage

Le modèle `spec/GatewayStorageAuthorization.tla` complète le cycle de vie par une ACL finement typée : identité participante × projet × ressource × permission (`read` ou `write`), attachée à une gateway qui doit elle-même disposer de la capacité de stockage. Il vérifie qu'une acquisition correspond exactement au projet et à la ressource de l'objet, que la révocation de la capacité retire les grants de stockage associés et que les objets déjà acquis restent consultables historiquement.


### Persistance distante sans IndexedDB

`openSharedDocument` accepte maintenant `persistLocally: false` : il ne relit pas le journal IndexedDB, n'y ajoute aucune mise à jour et n'exige pas de base locale. `openCollaborativeBlockDocumentRoom` propage ce mode et accepte `gatewayStorage` ainsi qu'une référence de snapshot distante. Le snapshot initial est chargé avant le démarrage du maillage ; `room.publishRemoteSnapshot({ revisionId, requestId })` publie ensuite un nouvel état immuable. Le mode par défaut reste `persistLocally: true`, afin de préserver le comportement et les données existants. La publication distante est explicite. `browser/src/documents/snapshot-manifest.js` enregistre désormais les références dans le magasin `settings` existant, sous une clé isolée par projet et ressource : aucune migration IndexedDB n'est nécessaire et aucun contenu documentaire historique n'est réécrit. Le manifeste est append-only, chaque `revisionId` ne peut pointer que vers un seul digest, les ajouts sont idempotents et la révision du manifeste permet un compare-and-swap entre onglets. La restauration peut retrouver une révision directement depuis ce manifeste. Les références conservent le `gatewayId` et le `machineId` de stockage quand ils sont fournis. Une révocation ne supprime pas les références historiques ; elle empêche les nouveaux appels autorisés vers la gateway et ne rend pas à nouveau accessibles des blobs qui n'avaient pas déjà été acquis localement.


### Adaptateur de snapshots pour le routeur de capacités

`browser/src/documents/gateway-storage-adapter.js` fournit maintenant `createGatewayDocumentStorageAdapter({ router })`. Il relie `putVersion` et `getVersion` au routage générique `document-storage`, calcule et vérifie SHA-256 côté client, encode les octets pour le protocole et contrôle de nouveau le digest après lecture. L'adaptateur ne manipule aucun jeton ni secret : l'identité de gateway, la session, le grant et l'endpoint restent sous la responsabilité du routeur. Les références retournées incluent le gatewayId lorsqu'il est disponible et doivent être persistées dans le manifeste de projet par le composant qui en est propriétaire.


### Vérification formelle des manifestes de snapshots

`spec/GatewaySnapshotManifest.tla` vérifie l'ajout append-only des références immuables, la détection explicite des conflits concurrents où une révision reçoit deux digests différents, le refus d'acquérir une référence en conflit, l'autorisation d'écriture du participant au moment de la publication, la révocation de ce droit pour les publications futures, l'acquisition avant lecture historique et la conservation des références et contenus déjà acquis après déconnexion ou révocation. Le modèle est exécuté par le workflow formel dédié. Les tests navigateur couvrent l'ajout, l'idempotence, le refus de réécrire une révision, la résolution d'une référence et le compare-and-swap.


### Distribution des références entre collaborateurs

La référence de snapshot n'est plus seulement une métadonnée locale : chaque session collaborative maintient aussi un `Y.Array` append-only dédié (`paillasse:snapshot-reference-events`) dans le document CRDT authentifié. Après dépôt du blob et enregistrement du manifeste local, la session publie la référence dans cette map ; les pairs autorisés la reçoivent par le canal de synchronisation Yjs déjà établi. Les références sont immuables par `revisionId` : un second digest pour la même révision est refusé. L'usage d'un tableau CRDT append-only, plutôt qu'une map à écriture concurrente de type last-writer-wins, garantit qu'un conflit entre deux publications simultanées reste détectable au lieu d'écraser silencieusement l'une des références. Le modèle formel représente cette fusion concurrente et vérifie que le conflit est explicite ; les snapshots déjà acquis restent lisibles même si un conflit apparaît ensuite. Les participants en lecture seule peuvent les consulter mais ne peuvent pas en publier. Le manifeste IndexedDB reste un index local de reprise ; il ne remplace pas l'état partagé. Le snapshot distant publié ne peut pas contenir sa propre référence sans circularité, mais cette référence est immédiatement propagée dans l'état collaboratif vivant et sera incluse dans les snapshots ultérieurs.


### Épinglage de la gateway d'origine pour les versions historiques

Une référence de snapshot mémorise le `gatewayId` et le `machineId` exacts qui ont reçu le blob. La lecture historique ne doit donc pas suivre aveuglément la route `document-storage` actuellement sélectionnée : `resolveGatewayRoute` accepte maintenant une identité de gateway explicite et revalide sa confiance, sa connexion, la fraîcheur de son manifeste et son grant propre. `gateway-storage-adapter.js` transmet cette identité lors de `getVersion` et vérifie que la réponse provient bien de la gateway et de la machine attendues. Changer la route courante n'altère ainsi pas l'origine des versions historiques ; si l'ancienne gateway est révoquée ou inaccessible, les copies déjà acquises restent disponibles, mais aucun accès distant n'est simulé ni redirigé silencieusement vers une autre gateway.
