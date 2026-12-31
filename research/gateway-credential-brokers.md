# Étude — Gateway personnelle, courtier de credentials et exécution sans secret dans la PWA

Date de revue : 31 décembre 2026.

## Synthèse

Le besoin correspond à une combinaison de trois motifs industriels :
1. **Backend for Frontend (BFF)** : le serveur local devient le client réel du fournisseur et conserve les jetons/secrets ; le navigateur lui adresse des demandes autorisées sans recevoir les credentials amont.
2. **AI gateway / inference proxy** : le serveur publie un catalogue d'alias/modèles, applique quotas et politiques, puis traduit l'appel vers le fournisseur avec ses credentials.
3. **Local secrets agent / workload identity** : un processus local déverrouille un coffre, gère les cycles de vie des credentials et expose des capacités limitées à ses clients.

La gateway personnelle pAIllasse est donc un **agent local de capacités et courtier de secrets**. Elle ne doit pas devenir un simple proxy HTTP ouvert, ni un serveur qui renvoie les clés au navigateur.

## 1. Précédent dans un prototype d'assistant web

Un prototype d'assistant web de l'écosystème contient déjà :
- \`browser/credentials.js\` : coffre navigateur chiffré AES-GCM, avec CryptoKey non exportable dans IndexedDB. Le code reconnaît lui-même que cette protection au repos ne protège pas contre une XSS ou du code de même origine compromis.
- \`browser/gateway-config.js\` : routage distinct LLM, audio et scoring, direct ou par gateway.
- \`enterprise-gateway/server.mjs\` et ses tests : serveur distant, destinations amont administrées, alias de modèles, secrets injectés côté serveur, authentification via reverse proxy de confiance, CORS par origine exacte, quotas et tailles bornés.
- un modèle formel de gateway d'entreprise : il vérifie que les secrets fournisseurs ne sont pas dans l'ensemble connu du navigateur et que les appels sont liés à une identité et à des modèles autorisés.
- ADR 0001 : rejette explicitement une gateway locale obligatoire pour préserver l'expérience « ouvrir simplement l'URL ».

Le modèle pAIllasse généralise cette base : une gateway peut être personnelle, d'organisation ou hébergée ; locale ou distante ; et exposer N capacités indépendantes. Le mode gateway personnelle doit être facultatif : le mode PWA autonome continue à fonctionner sans installation.

## 2. Références normatives et académiques

### 2.1 OAuth 2.0 for Browser-Based Applications — RFC 10017

La RFC 10017 (août 2026) classe le BFF en tête des architectures OAuth pour applications navigateur : le composant serveur détient les jetons d'accès/renouvellement et relaie les appels ; aucun jeton fournisseur n'est exposé à l'application web. Le token-mediating backend et le client OAuth entièrement navigateur offrent des garanties plus faibles.

Application pAIllasse : une gateway personnelle est un BFF local, avec un périmètre de capacités beaucoup plus large que l'inférence. Le navigateur doit uniquement obtenir une session éphémère vers la gateway ; jamais le secret amont.

Référence : https://www.rfc-editor.org/rfc/rfc10017.html

### 2.2 RFC 8252 — OAuth 2.0 for Native Apps

La RFC 8252 précise les précautions pour les services de boucle locale : écouter uniquement sur l'interface loopback, ouvrir le port seulement lorsque nécessaire et préférer l'adresse IP littérale de loopback à \`localhost\` pour éviter les ambiguïtés de résolution et les écoutes accidentelles sur le réseau.

Application : le mode loopback doit se lier à \`127.0.0.1\` et/ou \`[::1]\`, jamais à \`0.0.0.0\` par défaut. La gateway LAN est un mode de déploiement distinct, avec TLS obligatoire et authentification forte.

Référence : https://www.rfc-editor.org/rfc/rfc8252.html

### 2.3 Local Network Access (LNA) des navigateurs

Chrome a commencé à déployer le contrôle Local Network Access avec Chrome 142 : les accès d'une origine publique vers localhost ou le réseau local sont soumis à une permission navigateur dans un contexte sécurisé. Chrome 145 distingue les permissions loopback-network et local-network. Cette permission est une défense supplémentaire du navigateur, pas une authentification de la gateway. La gateway doit donc conserver ses contrôles Host, Origin et session indépendamment du navigateur.

Application : la PWA doit expliquer et demander l'autorisation LNA au moment du raccordement. Le client ne doit pas considérer l'échec de cette permission comme une panne du fournisseur. Les autres navigateurs et versions doivent être testés ; il faut conserver un parcours de déploiement où la gateway sert aussi la PWA en même origine lorsque cela est utile.

Références :
- https://developer.chrome.com/blog/local-network-access
- https://wicg.github.io/local-network-access/
- https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access/

### 2.4 OWASP — DNS rebinding et secrets

OWASP décrit le DNS rebinding comme un moyen pour un site malveillant d'atteindre un service local ou réseau privé. Les recommandations incluent authentification même sur localhost, validation stricte de Host, contrôle de Origin pour les opérations mutantes et absence de CORS permissif.

OWASP Secrets Management recommande le moindre privilège, des credentials courts/dynamiques, rotation, révocation, audit et absence de secrets dans les logs. Les secrets ne devraient être visibles qu'aux composants qui en ont réellement besoin.

Références :
- https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/11-Client-side/21-DNS_Rebinding
- https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html

### 2.5 NIST SP 800-57 — cycle de vie des clés

NIST sépare les phases pré-opérationnelle, opérationnelle, post-opérationnelle et détruite. La révocation ne doit pas être confondue avec la suppression des éléments d'audit ni avec l'effacement des données historiques. Les métadonnées de clés peuvent rester nécessaires après la fin de leur période d'usage.

Application : les credentials fournisseurs ont un état/version, une date et un historique d'administration. Révoquer un credential interdit les nouveaux appels ; cela ne supprime ni les traces des appels passés ni les résultats déjà produits.

Référence : https://doi.org/10.6028/NIST.SP.800-57pt1r5

### 2.6 SPIFFE / SPIRE et identité de workload

SPIRE atteste les nœuds et workloads, puis délivre des identités SVID aux workloads qui satisfont les règles d'attestation. Les identités de service sont vérifiables et renouvelables sans distribuer de secrets statiques à chaque workload.

Application : le protocole machine pAIllasse constitue le point de départ d'une identité de gateway. Une évolution vers des credentials de session signés, courts et liés à l'identité machine est préférable à une clé API longue durée partagée par toutes les PWA.

Référence : https://spiffe.io/docs/latest/spire-about/spire-concepts/

### 2.7 HashiCorp Vault Agent / Proxy

Vault Agent gère l'authentification, le renouvellement des jetons et le cycle de vie des secrets dynamiques. Vault Proxy fournit une façade locale pour éviter à chaque application d'intégrer directement le système de secrets.

Application : le processus pAIllasse peut fournir la même fonction de courtier local, mais avec un catalogue de capacités métier, une identité machine, un contrôle par utilisateur/projet et une trace documentaire.

Références :
- https://developer.hashicorp.com/vault/docs/agent-and-proxy/agent
- https://developer.hashicorp.com/vault/docs/agent-and-proxy/proxy

### 2.8 LiteLLM — AI Gateway

LiteLLM sépare le secret administrateur et les clés virtuelles clientes. Les applications s'authentifient auprès du proxy avec une clé virtuelle, tandis que les credentials des fournisseurs sont configurés côté proxy. La gateway expose un catalogue de modèles, des limites, des budgets et des politiques. Sa documentation décrit également les opérations de création/révocation de clés et la nécessité de synchroniser les révocations entre réplicas.

Application : le navigateur reçoit un identifiant de modèle opaque dans le catalogue local ; il ne choisit jamais l'URL amont ni le nom de secret. La gateway résout l'alias vers un fournisseur, une version de modèle, un endpoint fixe et un secret interne.

Références :
- https://docs.litellm.ai/docs/simple_proxy
- https://docs.litellm.ai/docs/proxy/api_key_auth
- https://docs.litellm.ai/docs/proxy/configuration/api

### 2.9 Recherche empirique sur les pratiques de gestion des secrets

Basak et al., « What are the Practices for Secret Management in Software Artifacts? » (2022), identifient 24 pratiques réparties en six catégories ; le déplacement des secrets hors du code vers des variables d'environnement ou des services externes, les secrets courts et le scan des dépôts sont des pratiques fréquentes.

Krause et al., « Pushed by Accident » (USENIX Security 2023), étudient les difficultés réelles des développeurs à prévenir et remédier aux fuites de secrets. L'étude insiste sur les contraintes d'adoption et sur la nécessité de rendre le parcours sécurisé praticable, pas seulement théoriquement correct.

Wang et al., « Credit Karma » (USENIX Security 2023), montrent que les credentials sur-privilégiés exposés dans les applications peuvent combiner des capacités qui dépassent largement le besoin légitime. Cela renforce l'intérêt d'un catalogue et de grants de capacité minimaux plutôt que d'une clé générale.

Références :
- https://arxiv.org/abs/2208.11280
- https://www.usenix.org/conference/usenixsecurity23/presentation/krause
- https://www.usenix.org/conference/usenixsecurity23/presentation/wang-xueqiang-karma

## 3. Architecture cible pAIllasse

### 3.1 Trois espaces de confiance

1. **PWA** : code navigateur potentiellement exposé aux extensions, XSS et dépendances compromises. Elle ne détient que les données et jetons éphémères nécessaires à l'interface.
2. **Gateway personnelle** : processus local ou LAN, identité machine propre, coffre chiffré, politiques, catalogues et adaptateurs fournisseurs. C'est elle qui détient les secrets amont.
3. **Fournisseurs** : OpenAI, Anthropic, fournisseurs de scoring, moteurs locaux et autres services. Les secrets ne sortent de la gateway que dans les en-têtes ou mécanismes d'authentification attendus par le fournisseur.

### 3.2 Parcours de démarrage et déverrouillage

- Installation facultative du runtime gateway.
- Première initialisation du coffre chiffré ; secret maître fourni par un mécanisme local sécurisé (trousseau du système, TPM/keystore ou phrase secrète interactive), jamais par le bundle PWA.
- Au démarrage, la gateway peut rester verrouillée ; aucune capacité nécessitant des credentials n'est annoncée comme disponible.
- Déverrouillage local explicite par le propriétaire. Verrouillage automatique après inactivité, arrêt ou fermeture de session selon politique.
- Les secrets fournisseurs sont provisionnés via CLI locale ou interface d'administration locale authentifiée. Ils ne sont jamais inclus dans un manifeste public, une réponse de catalogue, un harnais partagé ou une trace.
- Le stockage persistant utilise chiffrement authentifié et écriture atomique. Les permissions du fichier et du répertoire sont restreintes ; la clé de chiffrement n'est pas stockée à côté du coffre en clair.

### 3.3 Appairage PWA

- La gateway écoute d'abord sur loopback.
- Elle affiche un code de jumelage aléatoire, à durée courte et usage unique, visible uniquement dans la console ou l'interface locale de confiance.
- L'utilisateur saisit ou scanne le code depuis la PWA ; le protocole lie l'appairage à l'origine exacte de la PWA, au gatewayId et à un nonce.
- La gateway exige un clic/approbation locale explicite et émet une session éphémère limitée à une liste de capacités et une durée.
- Le jeton de session reste en mémoire dans la PWA ; il n'est pas persisté dans IndexedDB, le harnais, les URL ou les traces.
- La gateway peut révoquer une session, une origine appairée, une capacité ou son propre accès globalement.
- Un code de jumelage n'est jamais réutilisable ; une session expirée doit être renouvelée après une nouvelle preuve/approbation.

### 3.4 Défense des interfaces locales

- Bind loopback explicite (\`127.0.0.1\`, \`::1\`) par défaut ; pas de wildcard.
- Hôte HTTP validé contre la liste exacte des hôtes configurés ; rejeter les valeurs Host inattendues.
- Origine navigateur exacte, jamais \`*\`, jamais \`null\`, pas d'autorisation par suffixe.
- Rejeter les requêtes mutantes sans Origin valide et vérifier les en-têtes Fetch Metadata lorsque disponibles.
- Authentification obligatoire même sur localhost ; le réseau local n'est jamais une identité.
- CORS limité aux méthodes et en-têtes nécessaires ; pré-vol OPTIONS sans opération métier.
- Pas de cookies ambiants nécessaires : session par jeton Bearer éphémère, durée courte, scopes explicites, révocation serveur.
- Limites de taille, débit, durée, nombre de sessions, nombre de requêtes et idempotence.
- Ne pas suivre les redirections vers une destination amont arbitraire ; endpoints fournisseurs administrés et épinglés dans le catalogue.
- Pour un bind LAN : TLS obligatoire, hôtes exacts, authentification forte et pare-feu. Le mode LAN n'est pas une simple option de bind sans changement de sécurité.

### 3.5 Routage et catalogues

La gateway annonce les capacités et alias qu'elle est effectivement capable d'exécuter :
- \`llm-inference\` : alias → fournisseur, modèle upstream exact, endpoint fixe, credentialRef ;
- \`scoring\` : alias → moteur/endpoint, version de contrat, credentialRef ;
- \`audio-transcription\`, \`proof-assistant\`, \`model-verifier\`, etc. : mêmes règles génériques.

Le navigateur choisit un alias du catalogue signé et frais. Il ne peut pas fournir le secretRef, le fournisseur, le modèle amont ou l'URL amont. L'adaptateur serveur récupère le secret depuis le coffre et effectue l'appel.

Le même runtime peut exposer plusieurs capacités indépendantes, et la PWA peut être connectée à plusieurs gateways. Une gateway personnelle peut ne fournir que LLM/scoring tandis que des gateways séparées fournissent TURN, découverte, stockage ou preuve.

### 3.6 Direct versus gateway

Le mode direct demeure possible pour préserver l'ouverture immédiate de la PWA. Mais il est clairement étiqueté comme mode de sécurité moindre : la clé est nécessairement accessible au contexte navigateur qui effectue l'appel, même si elle est chiffrée au repos dans IndexedDB. Le chiffrement local protège surtout contre une lecture opportuniste du stockage au repos ; il ne protège pas contre le code exécuté dans la même origine.

Le mode personnel est la recommandation lorsque l'utilisateur possède des clés fournisseur et veut les protéger du contexte navigateur. La PWA n'a pas besoin de connaître la clé amont.

## 4. Machine à états des secrets

- \`absent\` : aucun credential configuré.
- \`provisioned\` : credential chiffré, mais coffre verrouillé ou provider indisponible.
- \`active\` : utilisable par les capacités autorisées.
- \`rotating\` : nouvelle version installée et testée ; l'ancienne peut encore être utilisée pour les appels déjà engagés selon politique.
- \`revoked\` : aucun nouvel appel n'est accepté ; sessions et dispatch futurs sont bloqués.
- \`destroyed\` : secret matériel supprimé ; seules les métadonnées d'audit non sensibles restent.

La rotation crée une nouvelle version ; elle ne réécrit pas les traces des appels antérieurs. La révocation d'un secret arrête les nouveaux dispatchs et ferme/annule explicitement les appels non terminés. Les résultats et traces déjà acquis restent consultables selon les droits documentaires.

## 5. Modèle formel et invariants

\`spec/GatewayCredentialVault.tla\` formalise les transitions suivantes : démarrage, déverrouillage/verrouillage, bind loopback/LAN, défi et approbation d'appairage, session limitée, expiration/révocation, provisionnement/rotation/révocation/réapprovisionnement de secret, invocation, succès/échec, arrêt.

Invariants visés :
- aucun secret fournisseur ni référence utilisable n'est transmis au navigateur ;
- un appel exige gateway déverrouillée, origine appairée, session valide et scope correspondant ;
- un appel exige un secret actif et un modèle publié dans le catalogue ;
- les sessions expirées/révoquées n'autorisent plus de nouveaux appels ;
- une gateway liée au LAN exige TLS ;
- les versions de secret utilisées par un appel sont épinglées dans sa trace ;
- les historiques de trace restent disponibles après révocation du secret.

Le modèle est volontairement fini et ne prouve pas l'implémentation cryptographique, la résistance du système d'exploitation, l'absence de compromission de processus, ni la sécurité d'un fournisseur distant. Il sert à vérifier les transitions et les invariants d'autorisation.

## 6. Décisions de conception

- **Pas de clé fournisseur dans le navigateur** en mode gateway personnelle.
- **Pas de clé globale permanente PWA → gateway** ; utiliser un appairage explicite et des sessions courtes, scopes limitées.
- **Pas de confiance implicite dans localhost** ; authentification, Origin/Host et LNA restent requis.
- **Pas de destination amont fournie par le client** ; le catalogue est administré par la gateway.
- **Pas de stockage en clair à côté du coffre** ; la clé maître vient d'un trousseau système ou d'une saisie interactive.
- **Pas de révocation rétroactive des données** : elle bloque les nouveaux usages mais préserve les résultats et traces historiques.
- **Pas d'installation obligatoire** : la PWA autonome reste disponible.

## 7. Étapes de réalisation

1. Modèle TLC et revue des invariants.
2. Coffre local chiffré, cycle unlock/lock, rotation et révocation.
3. Serveur local loopback avec appairage à usage unique, sessions éphémères, vérification Origin/Host et CORS strict.
4. Adaptateur LLM OpenAI-compatible et scoring, résolus par alias de catalogue.
5. Intégration du client PWA et des traces de provenance.
6. Mode LAN HTTPS et tests de compatibilité navigateur/LNA.
7. Étude de stockage OS (Keychain macOS, Credential Manager Windows, Secret Service Linux) et intégration native.


## 8. Traduction en code dans pAIllasse

La branche de travail ajoute maintenant un premier paquet gateway indépendant du navigateur :

- gateway/src/secret-vault.mjs : coffre chiffré AES-256-GCM, clé dérivée scrypt, permissions restrictives, écritures atomiques, verrouillage manuel/automatique.
- gateway/src/local-server.mjs : serveur loopback par défaut, contrôle Host/Origin, CORS strict, appairage à usage unique, sessions éphémères limitées par capacité, révocation de session ; bind LAN refusé sans TLS.
- gateway/src/provider-adapter.mjs : alias de modèles vers endpoint amont fixe et credentialRef interne, injection du secret serveur, rejet des champs d'authentification/destination fournis par le client, refus des redirections.
- gateway/src/runtime.mjs : composition avec le gestionnaire de requêtes générique pAIllasse, le registre de sessions et les adaptateurs de fournisseurs.
- browser/src/gateways/local-pairing.js : appairage de la PWA et session conservée uniquement en mémoire.
- spec/GatewayCredentialVault.tla / .cfg : modèle de coffre, de sessions, de révocation et de conservation des traces.

Les tests ciblent le coffre, les limites Origin/Host, le jumelage à usage unique, les scopes, la révocation, l'injection des secrets côté serveur et un flux d'inférence complet via la gateway personnelle.

Les limites restent explicites : le signataire de preuve machine doit être raccordé à la clé non exportable pAIllasse ; une CLI terminale de gestion du coffre est ajoutée, mais il n'y a pas encore de CLI de démarrage du service, d'installateur, d'interface d'administration des capacités, ni d'intégration native au trousseau du système. La gateway LAN TLS et les permissions Local Network Access doivent être validées sur de vrais navigateurs avant déploiement.


## Consentement explicite pour le mode direct

Le mode direct sans credential (par exemple un moteur local sans clé fournisseur) reste utilisable sans exposer de secret. En revanche, lorsqu'un profil direct possède un credentialRef, la clé est chargée par le contexte navigateur et doit être classée comme exposée au JavaScript de la PWA.

L'interface de configuration demande désormais une confirmation explicite avant la découverte des modèles ou l'enregistrement d'une clé. Les anciens profils sont conservés sans migration destructive ; leur première utilisation déclenche une confirmation, enregistrée dans le profil. Le refus annule l'appel avant le chargement du credential ; l'API de récupération elle-même refuse aussi un profil sans confirmation. Le consentement peut être révoqué depuis les paramètres du profil sans supprimer la clé. L'utilisateur peut ainsi continuer à utiliser un moteur direct, mais l'exposition n'est plus silencieuse.

Le modèle spec/GatewayCredentialExposure.tla distingue gateway, direct sans secret et direct avec secret. Il impose l'opt-in explicite pour le dernier mode, révoque ce consentement lors de la révocation du credential et conserve les traces historiques. Le mode gateway est le chemin prévu pour utiliser des clés fournisseurs sans les placer dans le navigateur.
