# Collaboration runtime — première tranche intégrée

Statut : moteur expérimental intégré et testé ; le parcours utilisateur complet n'est pas encore activé dans le produit par défaut.

## Capacités livrées

- Documents Yjs indépendants du domaine, identifiés par `projectId` et `resourceId`.
- Persistance locale append-only dans le magasin générique `operations` de la base produit pAIllasse.
- Protocole binaire versionné pour échanger vecteurs d'état et mises à jour.
- Hub de synchronisation d'un document sur plusieurs `RTCDataChannel`.
- Rendez-vous Nostr éphémère : sujet HMAC opaque, contenu AES-GCM chiffré, événements signés par une clé de session éphémère.
- Négociation WebRTC : offreur déterministe, offres/réponses SDP et candidats ICE ciblés via Nostr.
- Raccordement du DataChannel à sa réception. Le répondeur envoie sa réponse SDP sans attendre l'événement `datachannel`, qui peut dépendre de la poursuite de la négociation SCTP.
- Identités ECDSA P-256 durables pour le propriétaire d'un projet et les participants.
- Preuve de session signée qui lie l'identité durable à l'identifiant du projet, à la clé Nostr éphémère et à l'identifiant de session.
- Grants d'accès signés par la clé propriétaire, limités aux rôles et permissions déclarés dans la configuration du produit.
- Révocations signées, conservées comme opérations append-only.
- Contrôle d'accès explicite avant création d'une connexion pair-à-pair ; le moteur refuse les pairs par défaut.

## Identité et contrôle d'accès

Le runtime utilise deux niveaux de clés :

1. Une identité propriétaire par projet, dont la clé publique constitue la racine de confiance du projet.
2. Une identité participante locale, persistante dans le profil navigateur.

Les clés privées sont conservées sous forme de JWK chiffrés par le coffre de credentials AES-GCM déjà présent dans pAIllasse. Elles sont réimportées en clés ECDSA non exportables pour les opérations de signature. Les enregistrements d'identité ne contiennent pas de clé privée en clair.

Une preuve de session est signée et liée à :
- l'identifiant durable du projet ;
- la clé publique Nostr éphémère de la session ;
- l'identifiant de session Nostr ;
- un nonce et un horodatage.

Le propriétaire émet des grants qui associent une identité participante à un rôle et à un sous-ensemble des permissions de ce rôle. Les rôles et permissions sont déclarés dans `collaboration.roles` du manifeste produit. Le rôle `owner` correspond à la clé racine du projet et ne peut pas être accordé par un grant ordinaire.

Le callback `authorizePeer` reçoit la preuve et le grant. Il vérifie la signature, le projet, la session, le rôle et les révocations connues avant d'autoriser la création de la connexion WebRTC. Le secret d'invitation Nostr ne vaut jamais adhésion au projet.

## Données persistées et compatibilité

Aucune version de schéma IndexedDB n'est modifiée :

- les identités sont ajoutées au magasin existant `settings` ;
- les clés privées chiffrées utilisent le coffre de credentials existant ;
- les grants et révocations sont ajoutés au magasin existant `operations` ;
- les mises à jour Yjs restent des opérations distinctes.

Les identifiants d'opération sont déterministes pour les grants et les insertions sont idempotentes. Les données existantes ne sont ni converties, ni remplacées, ni supprimées. Les nouveaux enregistrements sont additifs.

## Transport

Nostr transporte uniquement les messages de rendez-vous et de signalisation (`hello`, `offer`, `answer`, `ice`, `bye`). Les preuves d'identité et grants sont inclus dans les messages de contrôle chiffrés ; aucun document, opération CRDT ou contenu métier n'est publié aux relais.

Les documents, commentaires et contenus métier passent par les WebRTC DataChannels. `createPeerSyncHub` conserve un contrôle distinct des droits locaux `read` et `write`. Un participant en lecture seule peut recevoir les mises à jour, mais ne peut pas émettre ses propres changements.

## Limites avant activation produit

La capacité reste désactivée dans `public/product.json` tant que les éléments suivants ne sont pas terminés :

- interface de création/lecture des liens d'invitation, affichage de leur expiration et révocation explicite des liens actifs. Les primitives de création, de parsing et de renouvellement par rotation du secret sont déjà présentes. Le jeton est un bearer token encodé en base64url, non une signature : il doit être traité comme un secret ; son fragment URL n'est pas envoyé dans la requête HTTP ;
- export, sauvegarde et restauration des identités pour éviter une dépendance à un seul profil navigateur ;
- propagation fiable des grants et révocations aux répliques hors ligne ; une révocation locale n'est effective chez les autres pairs qu'après sa réception ;
- interopérabilité avec des relais Nostr publics et connexions entre réseaux différents ;
- configuration et validation de serveurs STUN/TURN ;
- présence, curseurs, sélections et voix ;
- adaptateur qui relie les documents collaboratifs aux objets métier d'un produit spécialisé.

Le smoke test Chromium utilise un relais Nostr simulé, mais de vrais événements Nostr signés/chiffrés, de vraies `RTCPeerConnection`, de vrais DataChannels et deux documents Yjs. Il valide le protocole local de bout en bout, pas l'interopérabilité Internet ni le fonctionnement TURN.

## Vérifications CI

La CI doit :
1. exécuter les tests d'identité, de grants, de révocation et de synchronisation ;
2. construire le bundle navigateur avec Yjs et Nostr Tools embarqués ;
3. vérifier le précache du bundle par le Service Worker ;
4. exécuter le smoke test Chromium avec deux pairs locaux et des modifications concurrentes.
