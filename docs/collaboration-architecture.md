# Architecture de collaboration multi-produit

Statut : architecture de référence pour le socle technique pAIllasse.

## Décision de responsabilité

pAIllasse possède toute la plomberie technique de collaboration et de sécurité : identités durables et d'appareils, cryptographie, authentification, cérémonies de vérification, attestations de confiance, politiques de confiance, invitations, autorisation sur les ressources, découverte, transport, synchronisation, révocation, stockage et récupération.

ICARE ne porte que sa méthode maïeutique, ses contenus et ses règles métier. Il consomme les capacités exposées par pAIllasse ; il ne possède ni ne réimplémente identité, confiance, vérification, politique d'accès, autorisation ou réseau.

Cette frontière s'applique également aux autres produits : le socle décide et applique les règles techniques d'accès aux ressources. Les produits peuvent configurer les besoins fonctionnels et les opérations métier, mais ne sont pas propriétaires de l'infrastructure d'identité ou d'autorisation.

## Identités et autorisations distinctes

- `ActorIdentity` : identité cryptographique durable d'un acteur, racine de confiance.
- `DeviceIdentity` : identité et clé propres à un appareil, certifiées par l'acteur.
- `SessionIdentity` : identité éphémère liée à un appareil et à un défi frais.
- `TrustAttestation` : déclaration signée qui précise qui a vérifié quoi, comment, quand, pour quelle portée et jusqu'à quand.
- `AccessGrant` : décision distincte accordant des permissions sur un projet ou une ressource.
- `Revocation` : retrait signé d'un appareil, d'une attestation ou d'un grant.

Une clé prouve la maîtrise de cette clé, pas l'identité humaine attendue. Une attestation de confiance ne donne aucun droit par elle-même. Un grant ne peut être émis qu'après vérification de la politique pAIllasse.

Chaque appareil possède ses propres clés. L'enrôlement, la certification, la révocation, la rotation et la récupération sont explicites. La copie de la même clé privée sur plusieurs appareils est déconseillée.

## Découverte et transport

1. Un événement public NOSTR ou un lien permet de découvrir un point de rendez-vous.
2. Le pair présente une identité, un certificat d'appareil et une preuve de possession liée à un défi frais.
3. pAIllasse vérifie l'identité cryptographique et les attestations disponibles.
4. Si nécessaire, une cérémonie humaine (QR/SAS en personne, appel vidéo, canal indépendant, empreinte prééchangée) lie la personne reconnue à la clé présentée.
5. Le propriétaire ou la politique pAIllasse décide explicitement de l'accès et émet un grant signé distinct.
6. WebRTC transporte ensuite les données autorisées. Les mises à jour CRDT, documents et opérations ne transitent pas par NOSTR.

NOSTR n'est ni un annuaire de droits, ni une autorité de confiance, ni un mécanisme d'autorisation. Le transport chiffré ne remplace jamais l'autorisation.

## Cérémonies et ergonomie

Les méthodes de vérification ont des garanties différentes et restent explicites : QR/SAS frais, vidéo/voix avec reconnaissance via une relation préexistante, canal indépendant, empreinte prééchangée, attestation organisationnelle ou authentification WebAuthn complémentaire.

Le parcours standard masque le jargon cryptographique. Il présente le nom déclaré comme non vérifié, explique le projet et les permissions, montre l'étape en cours et laisse le choix d'une méthode adaptée. La reconnaissance de la personne et l'octroi de permissions sont deux décisions séparées. Des alternatives accessibles sont prévues si caméra, audio, smartphone ou biométrie ne sont pas disponibles.

Aucune vidéo ni donnée biométrique n'est conservée par défaut. Les défis doivent être frais et liés à la session ; leur consommation unique doit être garantie par un registre anti-rejeu persistant, qui reste à livrer.

## Autorisation, révocation et fonctionnement hors ligne

L'autorisation est deny-by-default et vérifiée aux frontières des opérations sensibles, pas seulement dans l'interface. Les invitations, identifiants NOSTR et noms affichés ne donnent aucun droit. Les grants sont limités par projet/ressource, permissions et expiration ; les révocations sont signées et idempotentes.

Une révocation ne peut pas effacer les copies déjà reçues par un participant précédemment autorisé. En situation hors ligne, l'impossibilité d'obtenir un état de révocation suffisamment frais doit conduire à un refus pour les opérations sensibles, ou à une dégradation bornée par une politique explicite.

## Responsabilités des modules

| Module | Responsabilité |
|---|---|
| Identity vault | Clés racines/appareils, preuves de possession, signature et vérification |
| Trust verification | Défis de session, attestations de vérification, méthodes et durée |
| Access policy | Grants, permissions, révocations et décision d'accès |
| Invitation manager | Jetons temporaires, expiration et périmètre |
| NOSTR signaling | Découverte et signalisation chiffrée uniquement |
| WebRTC mesh | Négociation de canaux entre pairs autorisés |
| Peer sync | Réplication CRDT sur canaux déjà autorisés |
| Project space | Ressources et état collaboratif durable |

## État de réalisation

L'existant fournit des identités participantes ECDSA P-256, des preuves de session, des grants signés, un journal de révocation, des invitations temporaires, une signalisation NOSTR chiffrée et une synchronisation WebRTC/CRDT.

Le modèle racine multi-appareils, les cérémonies QR/SAS et vidéo, la récupération, l'anti-rejeu persistant et la politique de fraîcheur hors ligne restent des chantiers à livrer. Le dossier `research/identity-trust/README.md` détaille la gap analysis, les briques candidates, les parcours UX et les critères d'acceptation.

## Validation attendue

- deux appareils distincts avec des clés distinctes ;
- preuve de session fraîche liée à la clé d'appareil ;
- rejet des preuves rejouées, expirées ou destinées à une autre session ;
- vérification humaine liée au même défi que la clé cryptographique ;
- grant absent ou invalide : refus ;
- révocation : fermeture du canal et refus des opérations ultérieures ;
- panne ou retard des relais NOSTR : aucune élévation de privilèges ;
- tests de convergence et de fuite entre projets/produits ;
- parcours clavier/lecteur d'écran et test navigateur réel multi-réseaux.
