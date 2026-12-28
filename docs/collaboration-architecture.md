# Architecture de collaboration multi-produit

Statut : cible d'architecture ; les capacités décrites ne sont pas toutes livrées.

## Décision

pAIllasse possède la tuyauterie de collaboration indépendante du produit : espaces de travail, adhésion, invitations, transport, synchronisation CRDT, présence, coédition, coprésentation, reprise après déconnexion et politiques techniques de partage.

Le produit possède la sémantique métier : identité métier durable, règles d'autorisation, rôles propres au domaine, objets partagés, transitions et conséquences d'une opération. Le runtime ne déduit jamais une autorisation du seul fait qu'un participant connaît un identifiant de session ou un lien d'invitation.

## Identités distinctes

Les contrats distinguent quatre identités :

- `productId` : espace logique stable du produit, utilisé pour isoler configuration et données.
- `projectId` : identité durable d'un projet dans le produit. Elle survit aux invitations, aux sessions réseau et aux changements de transport.
- `sessionId` : identité éphémère d'une session de collaboration. Elle peut être renouvelée sans créer un nouveau projet.
- `participantId` : identité technique d'un participant dans une session. Elle n'est pas nécessairement son identité métier ni son identité humaine.

Les liens d'invitation sont des capacités d'accès temporaires, révocables et limitées à un périmètre. Ils ne remplacent ni `projectId`, ni l'authentification, ni l'autorisation métier.

## Responsabilités

| Composant pAIllasse | Contrat | Hors périmètre |
|---|---|---|
| `ProjectSpace` | Espace collaboratif, participants et ressources stables | Signification métier d'un projet |
| `InvitationManager` | Création, expiration, révocation et consommation d'invitations | Décider qu'un rôle métier peut modifier un objet |
| `AccessAdapter` | Appeler la politique d'accès fournie par le produit | Inventer les rôles ou droits du produit |
| `SignalingTransport` | Échange des offres/réponses et candidats ICE | Transporter le contenu métier |
| `WebRTCTransport` | DataChannels, négociation, reconnexion et relais | Définir les règles de fusion métier |
| `CRDTSync` | Réplication des mises à jour et convergence | Décider quelle valeur métier est légitime |
| `PresenceManager` | Présence, curseurs, sélections et état éphémère | Persister la présence comme donnée de référence |
| `DocumentSession` | Session générique d'édition et commentaires ancrés | Définir le type ou le sens métier d'un document |
| `PresentationSession` | Coprésentation et transfert de contrôle | Définir le parcours métier présenté |

Les produits enregistrent des adaptateurs versionnés pour leurs décisions métier. Les fichiers de configuration peuvent déclarer les rôles, les capacités et les ressources ; le code produit reste responsable des règles qui ne sont pas exprimables de façon sûre et déclarative.

## Découverte et transport

La découverte et la signalisation sont séparées du transport des données :

1. Un produit identifie le projet durable et demande à pAIllasse une session.
2. pAIllasse émet une invitation opaque, limitée dans le temps et révocable.
3. Un mécanisme de découverte/signalisaton configurable aide les navigateurs à se retrouver et à négocier la connexion.
4. ICE privilégie une connexion directe ; STUN aide à découvrir les chemins possibles.
5. Si le réseau l'exige, un TURN autorisé relaie les paquets. Les identifiants TURN sont temporaires et ne sont jamais embarqués comme secrets permanents dans la PWA.
6. Après établissement du canal, les messages collaboratifs transitent par WebRTC DataChannels. Le mécanisme de découverte ne devient pas un stockage ni un bus métier permanent.

Nostr peut être un adaptateur de découverte/signalisaton facultatif. Il ne transporte pas les documents, les opérations CRDT ou les flux audio. Le runtime doit pouvoir remplacer cet adaptateur sans modifier les contrats de stockage ou de synchronisation.

## Synchronisation et persistance

- Les mises à jour CRDT sont des opérations de transport/réplication, pas une autorité d'accès.
- Les messages de présence et curseurs sont éphémères ; ils ne sont pas inclus dans les exports durables par défaut.
- Les opérations persistantes sont rattachées à `productId`, `projectId`, à une ressource stable et à une version de protocole.
- Les journaux sont append-only lorsque la convergence ou l'audit l'exige ; les règles de compaction et de suppression restent explicites.
- Une reconnexion reprend depuis les vecteurs d'état ou marqueurs de synchronisation, sans réécrire les données métier historiques.
- Une révocation doit empêcher les nouvelles opérations autorisées et fermer les canaux concernés. Elle ne prétend pas effacer les copies déjà reçues par un participant auparavant autorisé.

## Sécurité et confidentialité

- Un identifiant de projet ou de session n'est jamais une preuve d'identité.
- La validation des permissions est effectuée à chaque frontière d'opération sensible, pas seulement dans l'interface.
- Les secrets d'invitation et credentials temporaires ne sont pas écrits dans les journaux.
- Le relais TURN et les relais de découverte peuvent observer des métadonnées réseau, mais ne doivent pas recevoir le contenu métier en clair.
- Le transport chiffré ne remplace pas l'autorisation, l'intégrité des messages ni la validation des opérations.
- Les produits conservent leurs propres règles de confidentialité, de partage et de conservation.

## État de réalisation

Les PR de coprésentation, espaces de projet, gouvernance, bibliothèque partagée, transport WebRTC, collections et synchronisation de présence sont des implémentations progressives de cette cible. Leur présence en brouillon ne vaut pas disponibilité de production.

La validation de bout en bout doit couvrir au minimum : deux navigateurs sur deux appareils, réseaux différents, chemin direct et TURN, reconnexion, révocation, participant malveillant, concurrence d'écriture, conservation locale et absence de fuite entre produits.
