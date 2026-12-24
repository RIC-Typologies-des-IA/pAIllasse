# Extraction du moteur de collaboration

Statut : cartographie initiale du code existant et cible d'extraction.

## 1. Constat

La collaboration n'est pas entièrement dans la PWA `browser/`. Une partie significative est dans `pi-runtime/src/collaboration/`, au sein d'un runtime ICARE qui dépend également de Pi, Lemonade, Discord, Node.js et SQLite.

Cette implémentation ne doit donc pas être copiée telle quelle dans pAIllasse. Il faut séparer les primitives de réplication des objets métier ICARE, puis choisir le transport collaboratif cible.

## 2. Inventaire des modules existants

| Module Assistant-ICARE | Constat | Destination / traitement |
|---|---|---|
| `collaboration/crdt.js` | Vecteurs de versions, dots, MV-register et OR-set ; sans transport ni vocabulaire ICARE | Candidat direct au socle pAIllasse, après tests de contrat et revue des invariants |
| `collaboration/replica-store.js` | Identité durable de réplique et compteur SQLite ; indépendant de l'acteur humain | Concept générique à conserver ; adapter le stockage au runtime cible |
| `collaboration/peer-store.js` | Jetons de pairs, permissions read/write, révocation | Candidat générique, à compléter par un vrai modèle de principal et de politique |
| `collaboration/project.js` | URI `icare://`, manifeste ICARE et dimensions I/C/A/R/E codées en dur | À remplacer par une identité/manifest générique dans pAIllasse ; conserver l'adaptateur ICARE côté produit |
| `collaboration/model.js` | CRDT des propositions, champs et relations propres à l'ontologie ICARE | Reste dans Assistant-ICARE ou devient un adaptateur de domaine |
| `collaboration/project-membership.js` | Membership CRDT avec principal Discord et rôles owner/member | Séparer le modèle générique de grants et la politique métier ICARE |
| `collaboration/operation-store.js` | Journal transactionnel mais opérations limitées aux propositions et memberships ICARE | Extraire un journal d'opérations neutre ; les validateurs/materializers métier deviennent des adaptateurs |
| `collaboration/sync-engine.js` | Réplication bidirectionnelle, mais attribution du participant via `requestContext.discordIdentity` et materialization ICARE | Extraire le protocole de synchronisation ; injecter authentification, autorisation et traitement des opérations |
| `collaboration/projection-bridge.js` | Projection des propositions et relations ICARE vers CRDT | Reste côté Assistant-ICARE |
| `collaboration/projection-materializer.js` | Réécrit les tables SQL ICARE depuis les objets CRDT | Reste côté Assistant-ICARE |
| `collaboration/membership-requests.js` | Demandes d'adhésion Discord et décision owner/member | Le mécanisme de demande peut être générique ; Discord et la gouvernance sont des adaptateurs produit |
| `discord-access.js`, `discord-adapter.js` | Authentification et intégration Discord | Adaptateur d'identité du produit, sauf décision future d'en faire un plugin pAIllasse |

## 3. Transport collaboratif cible

Le moteur de collaboration doit séparer :

- **Identité durable** : identifiant stable du projet et de la réplique.
- **Rendez-vous** : invitations et informations renouvelables pour retrouver un pair.
- **Découverte et signalisation** : Nostr peut fournir un canal de découverte et de négociation, sans devenir le stockage du projet.
- **Transport temps réel** : WebRTC DataChannels pour les opérations et la présence ; audio après négociation si activé. TURN est un relais de connectivité optionnel.
- **Journal et réplication** : les opérations durables sont validées, dédupliquées et conservées sur les répliques ; elles ne sont pas publiées comme contenu métier sur les relais de signalisation.
- **Autorisation** : chaque opération distante est contrôlée par une politique explicite ; un lien d'invitation ou un identifiant ne confère pas automatiquement l'accès.

Le protocole HTTP de synchronisation entre pairs déjà présent dans `pi-runtime` est une capacité expérimentale distincte. Il peut rester un adaptateur de transport ou un outil de reprise, mais il ne doit pas être confondu avec la collaboration temps réel WebRTC.

## 4. Contrats cibles

Le cœur pAIllasse doit connaître des objets génériques :

- `ProjectIdentity` : identifiant durable, type de manifeste, version.
- `ReplicaIdentity` : identifiant d'installation et compteur monotone.
- `Principal` : type d'identité et identifiant opaque, sans supposer Discord.
- `Invitation` : rendez-vous renouvelable, durée et capacités accordées, sans identité de projet implicite.
- `OperationEnvelope` : id, projet, objet, type/version, dot, contexte causal, acteur, payload.
- `AccessDecision` : autorisation explicite pour une action et une ressource.
- `PeerSession` : pair authentifié, transport, capacités et état de connexion.

Le cœur fournit les mécanismes de validation structurelle, déduplication, causalité, transport et reprise. Le produit enregistre les types d'objets, validateurs métier, projections et politiques de rôle. Les validateurs métier sont exécutés aux frontières de confiance avant l'application d'une opération.

## 5. Séquence d'extraction

1. Isoler et tester les primitives CRDT pures sans les modifier.
2. Définir les enveloppes d'opération et de projet indépendantes d'ICARE.
3. Séparer journal append-only, allocation de dots, transport et projection métier.
4. Introduire un adaptateur de politique d'accès et un type Principal indépendant du fournisseur d'identité.
5. Conserver un adaptateur Discord dans Assistant-ICARE ; ne pas le rendre obligatoire pour pAIllasse.
6. Prototyper deux répliques de navigateur avec WebRTC, découverte/signaling et reconnexion.
7. Tester les duplications, l'ordre désordonné, les partitions, la révocation, la reconnexion et les opérations hors ligne.
8. Ne déclarer la collaboration opérationnelle qu'après tests multi-répliques réels.

## 6. Risques à traiter explicitement

- **Couplage caché au domaine** : `operation-store.js` et `sync-engine.js` ne sont pas génériques malgré leurs noms. Les extraire sans redessiner leurs dépendances transporterait le couplage dans pAIllasse.
- **Couplage à Discord** : l'attribution de participant et les rôles sont actuellement codés en dur. Une identité générique doit être injectée, pas simulée par un identifiant Discord.
- **Conflits de données** : les primitives CRDT préservent les valeurs concurrentes ; elles ne résolvent pas le sens métier. La résolution appartient au produit ou à une décision humaine.
- **Sécurité** : l'authentification d'un pair technique ne prouve pas à elle seule que l'acteur humain avait le droit d'émettre l'opération.
- **Disponibilité du transport** : Nostr/WebRTC/TURN doivent être découplés du journal durable afin qu'une panne de signalisation ne fasse pas perdre les opérations locales.
- **Données historiques** : l'ancien journal et les projections SQL ICARE doivent rester lisibles pendant la transition ; l'import doit être idempotent et non destructif.
