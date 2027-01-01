# Gateway personnelle pAIllasse

## Objectif

La gateway personnelle est un processus facultatif installé sur le laptop ou une machine du réseau local. Elle conserve les credentials fournisseurs et exécute les capacités au nom de l'utilisateur. La PWA ne reçoit jamais les clés OpenAI, Anthropic, de scoring ou autres.

L'utilisateur peut continuer à ouvrir la PWA sans rien installer. Il peut aussi installer sa gateway personnelle pour réduire l'exposition des credentials au contexte JavaScript du navigateur.

## Architecture de confiance

- **PWA** : détient uniquement une session gateway éphémère, limitée aux capacités approuvées.
- **Gateway** : détient le coffre chiffré, le catalogue de modèles, les endpoints amont administrés et les adaptateurs de capacités.
- **Fournisseur** : reçoit les appels depuis la gateway avec le secret correspondant.

La PWA choisit un alias de modèle présent dans le manifeste. Elle ne fournit jamais un endpoint amont, un identifiant de credential ou un modèle fournisseur réel. Le serveur résout l'alias vers sa configuration locale et injecte le credential dans l'en-tête attendu.

## Déploiement

### Loopback — mode personnel par défaut

Le processus écoute sur une adresse loopback littérale, par défaut 127.0.0.1. Il n'écoute jamais sur 0.0.0.0 ou :: par défaut. L'utilisation d'une adresse IP littérale évite les ambiguïtés de résolution associées à localhost (RFC 8252).

- HTTP est admis uniquement pour loopback.
- Le header Host doit correspondre exactement à l'adresse et au port d'écoute.
- Le header Origin doit correspondre à une origine HTTPS explicitement autorisée.
- Les origines null, les wildcards CORS et les suffixes de domaine ne sont jamais acceptés.
- Les requêtes métier exigent un jeton de session éphémère et un scope correspondant.
- Les cookies ambiants sont désactivés ; le client utilise credentials: omit.
- Le navigateur peut demander une permission Local Network Access avant de joindre la gateway. Cette permission dépend du navigateur et ne remplace jamais l'authentification applicative.

### Réseau local

Une gateway accessible depuis d'autres machines doit être configurée séparément :
- adresse d'interface explicite, jamais wildcard ;
- TLS obligatoire avec certificat valide pour le nom d'hôte utilisé ;
- liste exacte de allowedHosts et allowedOrigins ;
- authentification, appairage et scopes identiques au mode loopback ;
- pare-feu et politique de mise à jour du service.

Il ne suffit pas de changer 127.0.0.1 en 192.168.x.y. Le bind LAN élargit la surface d'attaque et doit être accompagné de TLS.

## Coffre de credentials

Le module gateway/src/secret-vault.mjs implémente un coffre chiffré :
- chiffrement authentifié AES-256-GCM ;
- dérivation de clé par scrypt avec sel aléatoire ;
- clé maître dérivée en mémoire, jamais écrite à côté du coffre ;
- fichier créé en permissions 0600 et répertoire privé 0700 (sur systèmes POSIX) ;
- écriture atomique par fichier temporaire, synchronisation et renommage ;
- verrouillage explicite et verrouillage automatique après inactivité ;
- API withSecret qui expose le credential uniquement au callback serveur, sans getter de lecture ordinaire ;
- métadonnées de références consultables sans valeurs secrètes.

La phrase secrète est demandée par l'adaptateur d'administration local au démarrage/déverrouillage. Elle n'est pas enregistrée dans la PWA ni dans le fichier de configuration. L'intégration native au trousseau macOS, Windows Credential Manager, Secret Service Linux ou TPM reste une étape ultérieure ; le coffre actuel utilise une phrase secrète et scrypt.

Le coffre protège les credentials au repos. Il ne protège pas un processus gateway déjà compromis, un compte OS compromis, un debugger attaché au processus ou un fournisseur distant malveillant. Le verrouillage efface la clé dérivée de la mémoire applicative au mieux ; les chaînes JavaScript et les copies du runtime ne permettent pas de promettre une zeroization absolue.

## Appairage et session PWA

1. L'administrateur déverrouille le coffre localement.
2. Il émet un code aléatoire d'appairage pour une origine exacte et une liste de capacités précise.
3. La CLI de démarrage génère et affiche le code hors du navigateur. Le code expire rapidement et ne peut être utilisé qu'une fois.
4. L'utilisateur saisit ce code dans la PWA.
5. La gateway vérifie le code, l'origine réelle de la requête et émet un jeton de session aléatoire.
6. La PWA garde le jeton uniquement en mémoire ; elle le renouvelle avant expiration par rotation, en conservant exactement les mêmes scopes.
7. À expiration, verrouillage, révocation ou fermeture de la gateway, la session ne permet plus de nouveaux appels.
8. La PWA peut révoquer sa session ; l'administrateur peut révoquer toutes les sessions en verrouillant la gateway.

Un jeton de session n'est pas une clé fournisseur. Il autorise uniquement les opérations listées dans ses scopes, pour une origine appairée, pendant une durée courte. Une XSS dans l'origine autorisée peut toutefois agir au nom de la session pendant sa validité : les scopes, l'expiration courte et la révocation limitent le risque, sans prétendre rendre une origine compromise inoffensive.

## Adaptateurs de capacités

gateway/src/provider-adapter.mjs résout un alias administré vers :
- capacité ;
- endpoint amont fixe ;
- modèle amont exact ;
- référence de credential interne ;
- mécanisme d'authentification serveur.

Le client ne peut pas injecter apiKey, Authorization, credential, baseUrl, endpoint, url, secretRef ou équivalent dans l'entrée. Les endpoints distants doivent être HTTPS ; HTTP est admis uniquement vers loopback. Les redirections amont sont refusées. Les corps d'erreur amont ne sont pas retransmis, afin d'éviter de divulguer des diagnostics contenant des secrets.

Le premier adaptateur prend en charge les opérations de génération OpenAI-compatible et les opérations de scoring configurées. D'autres adaptateurs (Anthropic, audio, preuve, vérification, etc.) seront ajoutés par capacité sans modifier le modèle de coffre.

## Traces et révocation

Les traces peuvent enregistrer l'alias choisi, la capacité, l'identité de gateway/machine, le modèle fournisseur réellement résolu, la version de credential (identifiant/version, jamais la valeur), le statut, l'heure et la causalité. Aucun jeton de session, secret fournisseur, phrase secrète ou en-tête Authorization n'est journalisé.

- Rotation : une nouvelle version est provisionnée, puis utilisée pour les nouveaux appels ; les appels en cours restent liés à la version épinglée.
- Révocation d'un credential : aucun nouveau dispatch ne peut utiliser ce credential ; un appel en cours est explicitement annulé/clos.
- Révocation d'une session ou d'une origine : aucun nouveau dispatch n'est accepté avec cette session.
- Verrouillage/arrêt : les sessions sont invalidées et les appels en cours sont clôturés explicitement.
- Historique : les traces et résultats déjà acquis restent consultables selon les droits documentaires ; la révocation ne réécrit pas le passé.

## État de l'implémentation

Le paquet gateway/ contient actuellement :
- coffre chiffré avec tests et CLI terminale pour initialiser, provisionner, supprimer et lister les références de credentials ;
- serveur HTTP loopback / HTTPS LAN, validation stricte Origin/Host et CORS, pairing one-shot et sessions scoped ;
- adaptateur fournisseur à alias de catalogue ;
- composition runtime avec le protocole de gateway pAIllasse ;
- tests d'intégration du flux d'inférence.

La gateway possède maintenant un enrôlement machine P-256 : la CLI génère la clé dans le coffre, la PWA approuve une demande JSON avec l'identité participante, puis la CLI importe le certificat signé. Le signataire Node produit des preuves vérifiées par le navigateur. La CLI démarre le service personnel et affiche le code d'appairage ; le panneau Gateways de la PWA permet d'approuver la machine, d'appairer le service, d'autoriser les capacités et de choisir les modèles. Le routage LLM du chat, la découverte de relais à la création d'un projet et le TURN optionnel des salles sont raccordés. Le renouvellement des sessions est testé.

La distribution n'est toutefois pas encore une livraison grand public complète : pas d'installateur signé ni de service OS supervisé, pas d'intégration au trousseau natif (macOS Keychain, Windows Credential Manager, Secret Service ou TPM), pas encore d'interface QR, et le mode LAN HTTPS doit être validé avec de vrais certificats, des navigateurs réels et des réseaux représentatifs. Le stockage documentaire distant et les capacités de preuve/vérification restent à implémenter. Le mode loopback est le chemin d'usage prioritaire actuellement.


## Consentement explicite pour le mode direct

Le mode direct sans credential (par exemple un moteur local sans clé fournisseur) reste utilisable sans exposer de secret. En revanche, lorsqu'un profil direct possède un credentialRef, la clé est chargée par le contexte navigateur et doit être classée comme exposée au JavaScript de la PWA.

L'interface de configuration demande désormais une confirmation explicite avant la découverte des modèles ou l'enregistrement d'une clé. Les anciens profils sont conservés sans migration destructive ; leur première utilisation déclenche une confirmation, enregistrée dans le profil. Le refus annule l'appel avant le chargement du credential ; l'API de récupération elle-même refuse aussi un profil sans confirmation. Le consentement peut être révoqué depuis les paramètres du profil sans supprimer la clé. L'utilisateur peut ainsi continuer à utiliser un moteur direct, mais l'exposition n'est plus silencieuse.

Le modèle spec/GatewayCredentialExposure.tla distingue gateway, direct sans secret et direct avec secret. Il impose l'opt-in explicite pour le dernier mode, révoque ce consentement lors de la révocation du credential et conserve les traces historiques. Le mode gateway est le chemin prévu pour utiliser des clés fournisseurs sans les placer dans le navigateur.


### Découverte et raccordement depuis la PWA

Le client appelle le point well-known, vérifie les métadonnées publiques, demande une preuve cryptographique fraîche et vérifie que celle-ci lie le nonce, l'endpoint, le gatewayId, le machineId et l'identité propriétaire. Ce n'est qu'après cette vérification qu'il consomme le code d'appairage. Il vérifie ensuite le manifeste signé avant de rendre les capacités éligibles.

Aucun grant n'est créé automatiquement. L'utilisateur doit autoriser chaque capacité annoncée, puis la route correspondante est enregistrée. Un nouvel appairage pour la même origine invalide les anciennes sessions de cette origine. La déconnexion révoque le jeton courant et marque la gateway déconnectée ; les grants historiques restent conservés mais ne permettent plus de dispatch tant que la connexion et le manifeste ne sont pas de nouveau valides.


## Déploiements à capacité unique

Une gateway n'est pas tenue de fournir l'inférence. Le runtime accepte désormais un catalogue de fournisseurs vide dès lors qu'au moins une autre capacité est configurée. Les capacités `peer-discovery` et `turn-relay` sont indépendantes : une gateway peut n'exposer que la découverte, une autre uniquement TURN, une autre les deux. Il n'existe pas de dépendance protocolaire entre ces deux capacités.

Le client ne transmet aucun paramètre de serveur de relais ni credential TURN choisi arbitrairement : les capacités réseau reçoivent une requête vide et dérivent leur résultat de l'identité authentifiée et du contexte de politique côté gateway. Les credentials TURN sont temporaires et bornés en durée. La découverte retourne des relais WSS validés.

Un test runtime couvre maintenant une gateway personnelle « découverte seule », sans modèle d'inférence et sans TURN, depuis le pairing jusqu'à l'appel authentifié de la capacité.


## Stockage de documents par gateway

Le runtime peut exposer `document-storage` sans fournir d'inférence, de scoring ou de relais réseau. Dans la configuration de démarrage, `documentStorage` reçoit un `rootDirectory` et une fonction de politique `authorize`. La politique est appelée pour chaque lecture et écriture avec l'identité authentifiée et les identifiants de projet, ressource et révision. Les objets sont immuables et adressés par leur digest SHA-256 ; il n'existe pas d'opération de suppression dans ce contrat. Les données devraient être chiffrées côté client avant envoi si l'opérateur de la gateway ne doit pas pouvoir lire leur contenu.


Pour activer ce stockage dans la CLI, ajoutez une section `documentStorage` à `gateway.json` avec `directory` et des grants explicites : chaque grant associe un `projectId`, un `resourceId`, un `identityId` participant et une liste `permissions` contenant `read` et/ou `write`. Il n'existe aucun wildcard de projet, ressource ou identité. L'adaptateur de configuration refuse les grants trop larges ou mal formés. Exemple de forme :

```json
{
  "documentStorage": {
    "directory": "./data/documents",
    "grants": [
      {
        "projectId": "project:lab",
        "resourceId": "main-document",
        "identityId": "participant:replace-with-real-id",
        "permissions": ["read", "write"]
      }
    ]
  }
}
```

Le chemin est résolu relativement au fichier de configuration. L'ACL locale est un premier adaptateur explicite ; l'intégration ultérieure des grants de projet signés devra remplacer ou compléter cette politique sans accorder de droits implicites.
