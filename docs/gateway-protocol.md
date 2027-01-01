# Protocole d'échange avec une gateway pAIllasse

## 1. Principes

Le protocole est indépendant des capacités métier. Une gateway expose un manifeste signé et des opérations versionnées. L'identité de la gateway est son `gatewayId`, rattaché à un `machineId` ; les URL ne sont que des points d'accès. Plusieurs URL peuvent être associées à la même identité uniquement après vérification de la preuve machine.

Le client distingue strictement :
- découverte d'une adresse ;
- vérification de l'identité machine ;
- confiance accordée par l'utilisateur ou la politique ;
- connexion de transport ;
- authentification de session ;
- manifeste de capacités vérifié ;
- grant par capacité ;
- route sélectionnée.

Aucune de ces étapes ne peut être déduite d'une autre.

## 2. Découverte

Un mécanisme de découverte peut annoncer une URL et une identité candidate. Cette annonce est non fiable jusqu'à vérification cryptographique.

Le document de découverte est servi à `/.well-known/paillasse-gateway` et contient `protocol`, `protocolVersion`, `gatewayId`, `machineId`, `localId`, `ownerIdentityId` et le nom d'affichage. Le client recalcule `gatewayId = gateway:{machineId}:{localId}` et refuse toute incohérence.

Il génère ensuite un nonce imprévisible et appelle `POST /v1/identity/proof` avec `{ protocolVersion, nonce, endpoint, gatewayId }`. La gateway répond avec une preuve signée au format machine pAIllasse. La preuve doit lier exactement l'identité machine, l'identité propriétaire, l'endpoint, le gatewayId et le nonce, avec une fenêtre de validité courte. Le client vérifie la signature avec `verifyMachineIdentityProof`.

La découverte seule n'accorde aucun droit : l'utilisateur ou la politique doit encore approuver la gateway, puis une session doit être authentifiée.

## 3. Session et manifeste

Après vérification de l'identité et décision de confiance, le client ouvre un transport HTTPS/WebSocket/WebRTC adapté et établit une session authentifiée. Les jetons sont éphémères, gardés en mémoire et ne sont jamais enregistrés dans le registre, le harnais ou les traces.

Le manifeste est obtenu sur `GET /v1/manifest` et contient :
- protocole et version ;
- révision immuable du manifeste ;
- capacités exposées et version de leur contrat ;
- opérations ;
- catalogue exact de modèles lorsque la capacité en expose ;
- limites et contraintes propres à la capacité ;
- horodatage et preuve d'authenticité.

Un manifeste incomplet, invalide, non authentifié ou périmé n'est pas utilisable pour un dispatch. Un catalogue de modèles est propre à une capacité et à une gateway. Un identifiant de modèle n'est jamais interprété globalement sans son contexte fournisseur/gateway.

## 4. Invocation générique

Le transport générique utilise :

`POST /v1/capabilities/{capabilityId}/invoke`

Corps :

```json
{
  "protocolVersion": 1,
  "requestId": "uuid",
  "operation": "generate",
  "contractVersion": "1.0.0",
  "manifestRevision": "42",
  "modelId": "provider-model-exact-id",
  "input": {}
}
```

L'adaptateur d'authentification reçoit le contexte exact de l'invocation (identité de capacité, opération, révision de contrat/manifeste, modèle et entrée). Il doit appliquer les droits de la personne sur la ressource et le périmètre concernés, pas seulement vérifier qu'une session existe. Le serveur vérifie ensuite qu'un grant actif pour la capacité est présent. Les règles de portée métier restent dans l'adaptateur d'autorisation de l'hôte ; le protocole ne transforme pas un grant sur un projet en droit global.

La réponse est une enveloppe JSON versionnée :

```json
{
  "protocolVersion": 1,
  "requestId": "uuid",
  "status": "succeeded",
  "result": {}
}
```

En cas d'erreur, `status` vaut `failed` et `error` contient un code stable, un message non sensible et éventuellement un indicateur de réessayabilité. Les erreurs ne doivent jamais inclure de secret fournisseur.

Les capacités définissent leurs propres schémas `input` et `result`. Le protocole commun ne tente pas de normaliser les données de scoring, de preuve, de vérification ou de stockage dans un format unique.

## 5. Idempotence, concurrence et traces

- `requestId` est une clé d'idempotence stable pour une tentative ; une nouvelle tentative explicite reçoit un nouvel identifiant et référence le précédent.
- Le serveur ne doit pas exécuter deux fois une requête acceptée avec le même `requestId`.
- Une requête en cours épingle `gatewayId`, `machineId`, `capabilityId`, version du contrat, révision du manifeste, modèle exact et grant.
- Aucun changement de route ne redirige une requête en cours.
- Une déconnexion ou révocation clôture explicitement la tentative : résultat reçu, échec, annulation ou résultat inconnu. Le client ne fabrique pas un succès et ne rejoue pas implicitement sur une autre gateway.
- La trace enregistre le fournisseur réel, l'identité machine, l'opération, les versions, les dates, les statuts, la causalité et les références/hash des données, jamais les jetons ou clés API.

## 6. Révocation et transitions de connexion

Le cycle de transport est explicite : `disconnected → connecting → connected → authenticated`. Un échec ou une déconnexion peut ramener `connecting` ou `connected` à `disconnected`. Une nouvelle connexion doit refaire l'authentification et rafraîchir le manifeste ; un catalogue observé avant la reconnexion n'est pas considéré frais. La confiance et l'identité vérifiée sont conservées lors d'une simple déconnexion.

Un grant ne peut être créé qu'à partir d'un manifeste authentifié et encore frais. Un grant est lié à l'identifiant de capacité et à sa version exacte de contrat. Lorsqu'une gateway retire une capacité ou change son contrat, le grant antérieur est invalidé et doit être accordé à nouveau explicitement ; une réapparition ultérieure de la capacité ne réactive jamais un ancien droit. Un changement de catalogue de modèles sous un contrat inchangé ne révoque pas à lui seul le grant de capacité. La révocation d'un grant interdit les nouvelles invocations de cette capacité ; elle n'affecte pas les autres capacités fournies par la même gateway et invalide la fraîcheur du catalogue correspondant.

La révocation globale est terminale pour cette identité de gateway : elle interdit toute nouvelle utilisation, coupe les états de connexion, retire les grants et rend tous les catalogues non frais. Une annonce ultérieure ne peut pas réactiver cette gateway ; une nouvelle identité/clé doit être explicitement enregistrée et vérifiée.

Une invocation acceptée avant la révocation est épinglée à sa gateway, sa machine, sa capacité, son contrat, son modèle et son grant. Elle doit se terminer explicitement par succès, échec, annulation ou résultat inconnu ; elle ne bascule jamais silencieusement vers une autre gateway. Le modèle formel traite ces quatre issues comme des états terminaux distincts, puis réinitialise le contexte de la tentative suivante sans confondre deux traces. Les nouvelles invocations sont bloquées. Les versions et documents déjà acquis restent accessibles localement, sous réserve de leurs droits historiques. Une révocation ne peut pas effacer à distance une copie déjà téléchargée.

Le modèle TLC `spec/GatewayFabric.tla` vérifie notamment l'identité machine-scoped, l'authentification préalable à la fraîcheur du catalogue, les routes indépendantes, l'isolation des grants, la révocation, l'épinglage de la gateway dans la trace et la conservation des versions acquises.

## 7. Transport et sécurité

- HTTPS obligatoire hors boucle locale.
- Les URL ne contiennent jamais de credentials, de query secrets ou de fragments.
- Les jetons de session sont transmis dans les en-têtes ou le mécanisme de session du transport, jamais dans l'URL.
- Le serveur doit appliquer authentification, autorisation par capacité, quotas, limites de taille, timeouts et protection contre les replays.
- TURN est une capacité de relais de transport, pas un proxy applicatif général. Les credentials TURN sont temporaires et limités par durée et usage.
- Les capacités de découverte, TURN, stockage et inférence restent indépendantes.
- Une gateway peut fournir plusieurs capacités et un client peut utiliser plusieurs gateways simultanément.

## 8. État de réalisation

Le registre navigateur, les contrats de capacité, le client d'invocation, le routeur et la vérification cryptographique du défi d'identité machine sont implémentés. Un gestionnaire serveur générique de requêtes est également disponible : il expose les métadonnées, répond au défi d'identité, sert le manifeste, vérifie la session et les grants, contrôle les versions de contrat/modèle et applique l'idempotence par identité participante. Les adaptateurs de session et d'identité restent injectés par l'hôte ; ce gestionnaire n'est pas encore un binaire serveur déployable. Les adaptateurs concrets LLM/scoring/preuve/vérification/TURN/stockage et les tests interopérables client-serveur restent à livrer.


## 7. Contrats réseau : découverte et TURN

Les capacités réseau ont des contrats distincts, même lorsqu'elles sont exposées par la même gateway.

### peer-discovery

L'opération get-relays retourne un objet contenant une liste de 1 à 8 URL WSS NOSTR et une date expiresAt. Le client refuse les URL non chiffrées, les identifiants intégrés, les paramètres et les fragments. Ces relais ne confèrent aucun droit d'accès à un projet : la signalisation NOSTR reste chiffrée et l'autorisation de chaque pair reste effectuée par la politique de collaboration pAIllasse.

### turn-relay

L'opération get-ice-servers retourne une liste bornée de serveurs ICE TURN avec leurs URL turn:/turns:, leur nom d'utilisateur, leur credential temporaire et expiresAt. Les identifiants sont conservés uniquement en mémoire et ne sont jamais écrits dans IndexedDB, le harnais, les journaux ou les traces. Le client rejette les credentials expirés ou dont la durée de validité dépasse 24 heures. Les credentials TURN sont des secrets de transport temporaires, pas des autorisations de projet.

La découverte NOSTR et le relais TURN sont chargés par deux routes de capacité indépendantes. Ils peuvent donc provenir de deux gateways distinctes. Si la gateway de découverte disparaît, les pairs déjà connus et les connexions WebRTC directes restent utilisables. Si la gateway TURN disparaît ou si son grant turn-relay est révoqué, les allocations relayées par cette gateway sont considérées interrompues ; une nouvelle allocation peut être demandée à une autre gateway autorisée. Aucune de ces transitions ne doit imposer le passage par un serveur lorsque la liaison P2P directe fonctionne.


### Raccordement aux transports de collaboration existants

Le module browser/src/gateways/network-capabilities.js expose loadPeerDiscoveryConfiguration(router) et loadTurnRelayConfiguration(router). Le premier fournit le tableau relays à createNostrSignalingSession ; le second fournit iceServers à createWebRtcMesh. Les deux appels sont indépendants : l'échec ou la révocation d'une route TURN ne doit pas invalider une session de signalisation encore utilisable, et inversement. À expiration des credentials TURN, le client doit en demander de nouveaux avant une nouvelle allocation ; il ne prolonge ni ne réutilise implicitement des credentials expirés. Les contrôles authorizePeer et les grants de projet restent obligatoires dans le mesh : le fait d'obtenir un relais NOSTR ou TURN n'autorise jamais un pair à accéder aux documents.


Le serveur peut construire ses adaptateurs avec createNetworkCapabilityHandlers. Il fournit getPeerDiscoveryRelays pour la liste administrée des relais et issueTurnCredentials pour émettre des identifiants TURN temporaires propres au principal authentifié. Le client ne transmet ni liste d'URL, ni identifiant TURN, ni credential : ces paramètres relèvent exclusivement de la configuration et de la politique du serveur. L'adaptateur doit déléguer l'émission à un serveur TURN qui prend en charge des credentials temporaires (par exemple un mécanisme REST/TURN partagé), et non exposer un secret statique permanent.


## 8. Gateway personnelle : coffre et appairage PWA

Une gateway personnelle peut être installée sur le poste de l'utilisateur et exposer le même protocole pAIllasse sur loopback. Elle détient les credentials fournisseurs dans un coffre chiffré local ; la PWA ne reçoit jamais ces secrets. Le manifeste ne publie que des alias de modèles et des capacités. L'endpoint amont, le modèle réel et la référence de credential sont résolus exclusivement côté gateway.

### Appairage

- L'administrateur local déverrouille le coffre et émet un code aléatoire, à durée courte, lié à une origine exacte et à un ensemble explicite de capacités.
- La PWA envoie ce code à POST /v1/local/pair depuis l'origine autorisée.
- La gateway consomme le code une seule fois et retourne un jeton de session éphémère, sa date d'expiration et ses scopes.
- Le jeton est gardé en mémoire par le client et envoyé comme Bearer uniquement aux appels de capacité.
- POST /v1/local/revoke-session révoque le jeton courant. Le verrouillage de la gateway révoque toutes les sessions.

L'appairage ne transmet aucun credential fournisseur. Les scopes sont imposés lors de l'émission du code par l'administrateur ; le navigateur ne peut pas les élargir.

### Défense loopback et LAN

Le mode loopback écoute sur une adresse littérale 127.0.0.1 ou ::1. HTTP est admis uniquement dans ce mode. Le service vérifie le header Host exact, l'Origin exacte, n'autorise aucun wildcard CORS, refuse les cookies ambiants et utilise un Bearer court. L'adresse localhost n'est pas utilisée comme adresse de bind par défaut.

Le mode LAN exige un bind d'interface explicite, un certificat TLS, des allowedHosts exacts et les mêmes contrôles d'origine et de session. Un bind wildcard est interdit. La permission Local Network Access du navigateur peut s'ajouter à ces contrôles, mais ne les remplace pas.

### Contrat de secrets

Les opérations client ne peuvent fournir ni secretRef, ni apiKey, ni Authorization, ni baseUrl/endpoint/url. Les modèles du manifeste sont des alias ; le serveur mappe chaque alias à un endpoint HTTPS ou loopback administré, un modèle amont et une référence interne de coffre. Les redirections amont sont refusées. Les réponses d'erreur fournisseur sont remplacées par un code stable non sensible.

Le coffre actuel utilise AES-256-GCM et une clé dérivée par scrypt depuis une phrase secrète. La clé dérivée reste en mémoire et le coffre peut se verrouiller automatiquement. Le runtime de gateway exige un adaptateur de signature machine injecté : la signature doit être raccordée à la clé machine non exportable pAIllasse avant toute distribution. Une CLI terminale existe pour initialiser et provisionner le coffre ; la CLI de démarrage du service et l'intégration native au trousseau système restent à développer.


## Consentement explicite pour le mode direct

Le mode direct sans credential (par exemple un moteur local sans clé fournisseur) reste utilisable sans exposer de secret. En revanche, lorsqu'un profil direct possède un credentialRef, la clé est chargée par le contexte navigateur et doit être classée comme exposée au JavaScript de la PWA.

L'interface de configuration demande désormais une confirmation explicite avant la découverte des modèles ou l'enregistrement d'une clé. Les anciens profils sont conservés sans migration destructive ; leur première utilisation déclenche une confirmation, enregistrée dans le profil. Le refus annule l'appel avant le chargement du credential ; l'API de récupération elle-même refuse aussi un profil sans confirmation. Le consentement peut être révoqué depuis les paramètres du profil sans supprimer la clé. L'utilisateur peut ainsi continuer à utiliser un moteur direct, mais l'exposition n'est plus silencieuse.

Le modèle spec/GatewayCredentialExposure.tla distingue gateway, direct sans secret et direct avec secret. Il impose l'opt-in explicite pour le dernier mode, révoque ce consentement lors de la révocation du credential et conserve les traces historiques. Le mode gateway est le chemin prévu pour utiliser des clés fournisseurs sans les placer dans le navigateur.


### Découverte et raccordement depuis la PWA

Le client appelle le point well-known, vérifie les métadonnées publiques, demande une preuve cryptographique fraîche et vérifie que celle-ci lie le nonce, l'endpoint, le gatewayId, le machineId et l'identité propriétaire. Ce n'est qu'après cette vérification qu'il consomme le code d'appairage. Il vérifie ensuite le manifeste signé avant de rendre les capacités éligibles.

Aucun grant n'est créé automatiquement. L'utilisateur doit autoriser chaque capacité annoncée, puis la route correspondante est enregistrée. Un nouvel appairage pour la même origine invalide les anciennes sessions de cette origine. La déconnexion révoque le jeton courant et marque la gateway déconnectée ; les grants historiques restent conservés mais ne permettent plus de dispatch tant que la connexion et le manifeste ne sont pas de nouveau valides.
