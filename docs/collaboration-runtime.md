# Collaboration runtime — première preuve technique

Statut : prototype de synchronisation de documents ; pas encore une fonctionnalité de collaboration activable en production.

## Ce qui est livré dans cette tranche

- Un document Yjs indépendant du domaine, identifié par `projectId` et `resourceId`.
- Une persistance locale append-only dans le magasin générique `operations` de la base produit pAIllasse.
- Un protocole binaire versionné pour échanger vecteurs d'état et mises à jour.
- Un hub capable de synchroniser un document sur plusieurs `RTCDataChannel` déjà ouverts.
- Un rendez-vous Nostr éphémère, avec sujet HMAC opaque, contenu AES-GCM chiffré et événements signés par une clé de session.
- La diffusion d'une mise à jour reçue vers les autres pairs, sans renvoi à son émetteur.
- Des tests unitaires avec canaux simulés et un smoke test Chromium qui établit deux vraies connexions WebRTC locales et vérifie la convergence.

Yjs est utilisé comme candidat de prototype, pas encore comme décision irréversible pour tous les modèles métier. Ses mises à jour sont conçues pour être appliquées dans des ordres différents et plusieurs fois ; le prototype vérifie ces propriétés dans notre propre transport.

## Formats persistés

Chaque mise à jour locale est un enregistrement indépendant :

```json
{
  "opId": "UUID",
  "projectId": "identifiant-projet",
  "resourceId": "identifiant-ressource",
  "type": "yjs.document.update",
  "schemaVersion": 1,
  "payload": "Uint8Array",
  "createdAt": "date informative"
}
```

Le magasin IndexedDB `operations` est déjà namespacé par produit. Les mises à jour sont ajoutées, jamais remplacées. À l'ouverture, le document ne rejoue que les enregistrements correspondant exactement au projet, à la ressource, au type et à la version attendus.

Ce format est nouveau et ne réécrit aucune donnée historique. Il n'y a pas de conversion de `icare-browser`, des tours ICARE, du laboratoire ou des exports.

## Transport

`createPeerSyncHub` accepte des canaux de données déjà négociés. Il ne crée pas la connexion réseau. Il exige explicitement les droits locaux et un callback `authorizePeer` qui valide chaque pair ; sans décision positive, l'accès est refusé. Les droits `read` et `write` sont distincts. Un participant local en lecture seule peut demander et recevoir les mises à jour, mais ne peut ni émettre ses propres changements ni répondre à une demande de synchronisation d’un autre pair. `revokePeer` ferme le canal et retire le pair du hub.

Le propriétaire du client doit attacher le hub dès la création ou la réception du DataChannel, avant son événement `open`, afin que les deux côtés soient prêts pour l'échange initial des vecteurs d'état.

Le protocole v1 utilise deux types de trames :
- `1` : vecteur d'état Yjs ; le pair répond avec les éléments manquants ;
- `2` : mise à jour Yjs ; elle est appliquée localement puis diffusée aux autres pairs.

Les trames sont binaires, versionnées et plafonnées à 8 Mio. Un message invalide ferme le canal concerné et remonte une erreur au propriétaire du hub.

Le module Nostr transporte uniquement les messages de signalisation (`hello`, `offer`, `answer`, `ice`, `bye`). Il ne transporte aucun document, opération CRDT ou contenu métier. Le secret d'invitation ouvre le rendez-vous, pas les droits du projet.

## Ce qui n'est pas encore livré

Cette tranche ne fournit pas encore :

- la négociation des offres/réponses SDP et des candidats ICE ;
- le gestionnaire qui transforme les messages SDP/ICE en connexions WebRTC négociées ;
- le format utilisateur des liens d'invitation, leur renouvellement, leur expiration et leur révocation ;
- le fournisseur d'identité des participants et les politiques métier ; le moteur de transport exige toutefois déjà une décision d'accès explicite et une révocation technique ;
- la présence, les curseurs, les sélections ou la voix ;
- les serveurs STUN/TURN de production ;
- la fédération entre organisations ;
- l'adaptateur qui relie les documents collaboratifs aux objets métier ICARE.

Le manifeste produit ne doit donc pas activer `capabilities.collaboration` à ce stade. Le bundle technique est construit et testé, mais l'interface et le parcours d'accès attendent les étapes suivantes.

## Vérifications

La CI doit :
1. exécuter les tests de persistance et de convergence ;
2. construire le bundle navigateur avec Yjs embarqué ;
3. vérifier que le bundle est précaché par le Service Worker ;
4. exécuter le smoke test Chromium avec deux `RTCPeerConnection` locales, sans relais externe.

Le test WebRTC prouve le transport DataChannel dans le navigateur. Il ne prouve pas la signalisation Nostr, les connexions inter-réseaux, le fonctionnement TURN ni la sécurité d'une invitation.
