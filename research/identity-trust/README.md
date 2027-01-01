# Identité, confiance, vérification et autorisation décentralisées

Statut : recherche et architecture de référence — 30 décembre 2026  
Périmètre : socle technique pAIllasse. ICARE ne porte aucune responsabilité d'identité, de confiance ou d'autorisation.

## 1. Décisions structurantes

1. **NOSTR découvre, pAIllasse décide.** Les relais publics servent à découvrir un pair ou un rendez-vous et à échanger une signalisation limitée. Un événement NOSTR, un lien, un nom affiché ou un secret de rendez-vous ne confère jamais l'accès à un projet.
2. **La clé n'est pas la personne.** Une preuve cryptographique établit la maîtrise d'une clé. La reconnaissance d'une personne connue, une affiliation organisationnelle et la possession d'un appareil sont des assertions distinctes.
3. **Confiance et autorisation sont séparées.** Une attestation de vérification documente ce qui a été vérifié. Un grant distinct accorde les permissions. Une attestation ne doit jamais accorder de droits implicitement.
4. **Identité racine et appareils séparés.** Un acteur possède une identité durable et chaque appareil ses propres clés. Les clés privées ne sont pas copiées indistinctement entre appareils.
5. **La sécurité doit rester compréhensible.** Le parcours courant est fluide et peu intrusif ; les vérifications renforcées sont proposées au bon moment, avec explication de leur bénéfice et alternatives accessibles.
6. **Tout le socle technique appartient à pAIllasse.** ICARE conserve exclusivement sa méthode maïeutique, ses contenus et ses règles métier.

## 2. État de l'existant et gap analysis

Audit ciblé des modules de collaboration présents sur `main` au moment de la recherche. Les changements de code associés à la première primitive d'attestation sont isolés dans une PR d'implémentation distincte ; la présente PR ne contient que des documents.

| Domaine | Existant observé | Écart / risque | Cible |
|---|---|---|---|
| Identité participante | Identité ECDSA P-256 et coffre local | Modèle personne/acteur racine non formalisé | Identité racine durable, indépendante des sessions |
| Appareils | Preuve de possession d'une clé par session | Pas de registre complet multi-appareils | Identité de chaque appareil, certification et révocation |
| Authentification | Preuve de session liée au projet et à la clé | Ne prouve pas l'identité humaine attendue | Authentification cryptographique, vérification hors bande si nécessaire |
| Vérification humaine | Pas de cérémonie générique transversale | Risque de substitution de clé pendant l'approbation | Défi frais partagé et décision signée liée à la session |
| Confiance | Grants signés par le propriétaire | Reconnaissance et droit d'accès trop faciles à confondre | Attestations de confiance séparées des grants |
| Autorisation | Grants, permissions et journal de révocation | Fraîcheur des révocations hors ligne à formaliser | Refus par défaut, portée explicite, expiration et règles offline |
| Invitation | Secret éphémère, expiration et relais | Ergonomie et distinction invitation/adhésion à renforcer | Invitation lisible, révocable, limitée, sans privilège implicite |
| NOSTR | Découverte et signalisation chiffrée | Métadonnées publiques et attentes de confidentialité | Aucun contenu métier ni donnée personnelle en clair |
| Synchronisation | WebRTC et réplication collaborative | Cycle de vie du pair et fermeture après révocation à éprouver | Autorisation vérifiée à chaque frontière sensible |
| Expérience | Parcours techniques orientés clés/sessions | Trop de jargon et de manipulations possibles | Parcours guidé, progressif, explicable et accessible |

### Éléments existants identifiés

- `browser/src/collaboration/identity-vault.js` : identités participantes/propriétaires, clés ECDSA P-256, signature et preuve de session.
- `browser/src/collaboration/access-policy.js` : grants signés, permissions et révocations.
- `browser/src/collaboration/invitation.js` : invitations temporaires et secret de rendez-vous.
- `browser/src/collaboration/nostr-signaling.js` : signalisation NOSTR chiffrée.
- `browser/src/collaboration/webrtc-mesh.js` et `peer-sync.js` : transport et synchronisation.
- `docs/collaboration-architecture.md` et `docs/architecture-boundaries.md` : documents de frontière à aligner sur la décision pAIllasse/ICARE.

L'audit est ciblé ; il ne prétend pas remplacer l'analyse de toutes les branches de collaboration, un audit cryptographique indépendant ou une campagne multi-appareils en réseau réel.

## 3. Briques techniques : évaluation et recommandation

### 3.1 Cryptographie web native

**Recommandation : conserver Web Crypto comme premier choix** pour les opérations déjà couvertes et les formats existants, plutôt que d'ajouter une dépendance cryptographique sans besoin démontré.

- ECDSA P-256 est largement pris en charge par Web Crypto et correspond au socle actuel ; ne pas changer de courbe ni de format de clé sans migration versionnée.
- Générer les clés localement ; privilégier des objets `CryptoKey` non extractibles lorsque les flux le permettent.
- IndexedDB peut conserver des objets `CryptoKey` structurés, mais cela ne doit pas être présenté comme un coffre matériel : la protection dépend du navigateur, du profil et de l'appareil.
- Séparer clé racine, clé d'appareil et clés éphémères de session.
- Utiliser des défis aléatoires à usage unique, avec audience, projet, type de cérémonie et expiration ; conserver les identifiants consommés pour prévenir le rejeu.

Ne pas inventer une couche de chiffrement applicatif supplémentaire si le canal WebRTC sécurisé et les signatures de messages répondent déjà au besoin. Documenter précisément le modèle de menace et le chiffrement de bout en bout des contenus synchronisés.

### 3.2 WebAuthn et passkeys

**À intégrer comme facteur d'authentification locale / déverrouillage / réauthentification**, pas comme identité sociale ni comme clé de signature universelle de pAIllasse.

- API standard : WebAuthn Level 3 ; côté navigateur, `navigator.credentials.create()` et `get()`.
- Une passkey peut être synchronisée entre plusieurs appareils par l'écosystème de l'utilisateur, ou liée à un appareil. Ne pas supposer qu'elle est toujours matérielle ou propre à un appareil.
- Distinguer présence utilisateur et vérification utilisateur (UP/UV) ; demander UV pour les opérations sensibles lorsque la politique l'exige.
- Une assertion WebAuthn ne démontre pas à elle seule que l'utilisateur est la personne reconnue par le propriétaire du projet.
- Ne pas exporter ni réutiliser la clé WebAuthn comme clé d'identité applicative.
- Prévoir plusieurs authentificateurs, révocation, notification et récupération au même niveau de robustesse que l'authentification.

Bibliothèques : utiliser une implémentation WebAuthn maintenue si un composant serveur devient nécessaire. Dans le modèle strictement P2P, la cérémonie WebAuthn peut protéger un geste local, mais elle ne crée pas à elle seule un vérificateur de confiance distant ; le protocole de preuve applicatif doit rester explicite.

### 3.3 Modèle multi-appareils et signatures croisées

**S'inspirer du modèle de cross-signing de Matrix**, sans importer tout le protocole Matrix :

- une clé racine (ou ensemble de clés de récupération) certifie les clés d'appareils ;
- chaque appareil a sa propre clé et un libellé convivial ;
- une vérification d'appareil peut être réutilisée pour les sessions futures tant que sa certification est valide ;
- un appareil nouvellement ajouté ne doit pas devenir automatiquement fiable parce qu'il connaît le compte ou le nom du propriétaire ;
- prévoir révocation individuelle et rotation de la clé racine.

Matrix fournit un exemple éprouvé de clés maîtresses, auto-signature des appareils, signatures utilisateur et vérification QR. La transitivité doit cependant rester explicite et limitée dans pAIllasse.

### 3.4 QR, SAS et comparaison d'empreintes

**Brique recommandée pour la vérification en personne et l'enrôlement d'un nouvel appareil.**

- QR frais, à usage unique, lié à un défi, aux deux identités et à la session courante ; ne jamais encoder un secret durable ou un grant permanent dans un QR statique.
- SAS (short authentication string) calculé à partir du transcript complet du protocole, pas d'une chaîne arbitraire ; affichage de mots ou chiffres faciles à comparer.
- Les deux personnes doivent comparer les mêmes valeurs sur des interfaces indépendantes, puis confirmer explicitement.
- Proposer copier/partager une empreinte complète pour les cas experts, sans imposer cette manipulation au grand public.
- Expirer et invalider le défi à l'annulation, à la fermeture ou après une courte fenêtre.

Matrix QR/SAS est une référence d'ergonomie et de protocole ; réutiliser les principes, pas nécessairement son format propriétaire.

### 3.5 Vérification vidéo / voix

**Méthode de reconnaissance humaine facultative, utile pour une relation préexistante**, inspirée du partage protégé Nextcloud.

Parcours conseillé :
1. le destinataire demande l'accès et voit clairement « En attente de vérification » ;
2. le propriétaire reçoit une demande contextualisée (qui demande, quel projet, quelles permissions demandées, quel appareil) ;
3. les deux côtés rejoignent un appel vidéo/voix volontaire ;
4. l'interface affiche le même défi court et l'empreinte abrégée de la clé/session ;
5. les personnes confirment oralement le code, puis le propriétaire choisit « Je reconnais cette personne » ;
6. pAIllasse enregistre une attestation minimale liée à la clé et à la session ;
7. le propriétaire accorde séparément les permissions.

La vidéo est une aide à la reconnaissance, pas une preuve d'identité légale ou biométrique. Ne pas enregistrer l'appel, extraire de biométrie ou conserver des captures par défaut. Prévoir audio seul et canal indépendant comme alternatives.

### 3.6 Canal indépendant et attestations organisationnelles

- Confirmation via une adresse, un numéro ou une messagerie déjà connus avant l'invitation ; ne jamais utiliser uniquement les coordonnées fournies dans la demande.
- Attestation d'organisation (DID/VC ou certificat) si un émetteur est réellement configuré et approuvé ; vérifier émetteur, audience, sujet, statut et expiration.
- Une affiliation organisationnelle n'accorde pas automatiquement l'accès à un projet.
- Éviter d'imposer DID, blockchain ou PKI institutionnelle à tous les utilisateurs. Ce sont des adaptateurs optionnels, pas le socle obligatoire.

### 3.7 Capacités et délégation

UCAN / modèle de capacités est un candidat pour déléguer des permissions minimales entre acteurs ou appareils. Il ne faut pas remplacer les grants actuels sans étude de compatibilité et de coût. Si retenu :
- audience explicite ;
- capacités minimales et non ambiguës ;
- expiration courte et profondeur de délégation bornée ;
- révocation/rotation documentées ;
- aucun droit dérivé d'un événement NOSTR.

### 3.8 Transport et groupes

- WebRTC protège médias et data channels via DTLS-SRTP / DTLS ; ICE et TURN sont nécessaires pour la connectivité et peuvent avoir des implications de confidentialité réseau.
- TURN améliore la connectivité et peut masquer l'adresse IP d'un pair à l'autre, mais le relais connaît des métadonnées ; expliquer le compromis et ne pas promettre l'anonymat.
- NOSTR reste le rendez-vous / signaling ; ne pas lui confier la réplication des documents.
- MLS (RFC 9420) devient pertinent si pAIllasse a besoin d'une véritable couche de chiffrement de groupe avec gestion de membres/epochs ; il ne remplace pas l'autorisation applicative et ne doit pas être introduit par anticipation.

## 4. Modèle de domaine cible

- `ActorIdentity` : identité cryptographique durable d'un acteur, racine de confiance.
- `DeviceIdentity` : clé et métadonnées d'un appareil, certifiées par l'acteur.
- `SessionIdentity` : clé éphémère liée à un appareil, un nonce et un contexte.
- `VerificationChallenge` : défi frais, audience, sujet, méthode, échéance et état consommé.
- `TrustAttestation` : déclaration signée précisant qui a vérifié quoi, comment, quand, pour quelle portée et jusqu'à quand.
- `AccessGrant` : décision distincte de permissions sur un projet/une ressource.
- `Revocation` : retrait signé d'un appareil, d'une attestation ou d'un grant.
- `RecoveryRecord` : procédure de récupération versionnée et auditable, sans secret de récupération en clair dans le journal.

Les preuves doivent être typées et limitées : possession de clé, contrôle d'appareil, reconnaissance humaine, affiliation, authentification locale. Pas de score numérique universel de « confiance ».

## 5. Parcours ergonomiques recommandés

### 5.1 Première connexion à un projet

- Ouvrir un lien ou découvrir un pair ; afficher le nom du projet et l'identité annoncée, sans exposer de contenu privé.
- Afficher en langage simple : « Vous avez été invité à rejoindre ce projet. L'accès n'est pas encore accordé. »
- Expliquer qui pourra lire/modifier et ce qui sera partagé avant confirmation.
- Faire l'authentification cryptographique en arrière-plan.
- Ne demander une vérification humaine renforcée que si le propriétaire ou la sensibilité du projet l'exige.

### 5.2 Validation côté propriétaire

Une seule fiche de demande, avec :
- nom d'affichage choisi par le demandeur (clairement non vérifié) ;
- méthode(s) de vérification disponible(s) ;
- appareil et date de la demande ;
- permissions demandées, expliquées en termes concrets ;
- actions séparées : « Vérifier l'identité », « Autoriser la lecture », « Autoriser la modification », « Refuser ».

Ne pas fusionner « Je reconnais cette personne » et « Je lui donne accès ». Préselectionner aucun droit élevé. Le refus et l'annulation doivent être aussi simples que l'acceptation.

### 5.3 Gestion des appareils

Page « Mes appareils » :
- nom convivial modifiable, type approximatif et dernière activité ;
- indicateur « Cet appareil » ;
- états lisibles : actif, en attente de vérification, révoqué, expiré ;
- action « Ajouter un appareil » guidée par QR ou passkey/canal de récupération ;
- action « Révoquer » avec confirmation claire des conséquences ;
- notification sur les autres appareils après enrôlement ou révocation.

Ne jamais afficher les clés privées, identifiants de credential bruts ou empreintes complètes par défaut.

### 5.4 Gestion de la confiance

Présenter les assertions sous forme de faits :
- « Clé de cet appareil vérifiée en personne le … »
- « Personne reconnue par appel vidéo le … »
- « Affiliation confirmée par [organisation] jusqu'au … »

Montrer la portée, la date d'expiration et l'émetteur. Éviter un badge global « personne de confiance » qui masquerait ce qui a réellement été vérifié.

### 5.5 Proportionner la friction

- Projet personnel peu sensible : lien d'invitation, preuve cryptographique et approbation explicite peuvent suffire.
- Projet partagé sensible : comparaison QR/SAS ou canal indépendant.
- Projet très sensible : vidéo/voix ou attestation organisationnelle, plus confirmation distincte des permissions.
- Ne pas imposer une méthode indisponible sur l'appareil ou incompatible avec les besoins d'accessibilité ; proposer un chemin de niveau équivalent lorsque possible.

Ce sont des profils configurables, pas des niveaux automatiques ni des garanties juridiques.

## 6. Bonnes pratiques sécurité, confidentialité et accessibilité

### Protocoles et cycle de vie

- Défi cryptographiquement aléatoire, à usage unique, lié à l'audience, au projet, à l'appareil, à la session et au type d'opération.
- Vérifier signature, sujet, issuer, audience, portée, expiration et statut de révocation à chaque frontière sensible.
- Anti-rejeu persistant : une vérification acceptée ne peut pas être rejouée pour un autre appareil ou une autre session.
- Enrôlement/suppression d'un appareil requiert une réauthentification récente ou une autre preuve forte.
- Plusieurs authentificateurs et récupération robuste ; la récupération ne doit pas être le chemin le plus faible.
- Notifier l'utilisateur via un canal déjà approuvé après ajout, révocation ou récupération.
- Les révocations locales sont immédiates ; les appareils hors ligne doivent respecter des limites de fraîcheur explicites. Une révocation ne peut effacer les copies déjà téléchargées.
- Journaux d'audit minimaux, sans secret d'invitation, vidéo, biométrie ou données personnelles inutiles.

### Ergonomie et accessibilité

- Langage utilisateur : éviter « DID », « nonce », « clé publique », « SAS » dans le parcours standard ; réserver les détails à « Informations avancées ».
- Montrer l'étape courante, le pourquoi, le résultat et l'action suivante ; éviter les écrans techniques sans issue.
- Donner un retour explicite avant et après les dialogues système WebAuthn/passkey.
- Laisser le choix entre méthodes ; ne pas supposer que biométrie, caméra, smartphone ou audio sont disponibles.
- Ne pas exiger de recopier ou mémoriser des codes longs. Pour une comparaison courte, permettre écoute/lecture, copier-coller et alternatives.
- Respecter WCAG 2.2 AA : navigation clavier, focus visible, annonces de statut aux lecteurs d'écran, contrastes, cibles tactiles suffisantes, erreurs récupérables.
- Authentification accessible : ne pas imposer une tâche cognitive (mémorisation, puzzle, transcription) sans alternative ou mécanisme d'assistance.
- Préserver l'annulation, la reprise et la possibilité de revenir plus tard sans perdre l'état.
- Ne jamais faire passer un échec technique pour un refus humain ; expliquer les différences.

## 7. Politique et autorisation

La politique pAIllasse décide en fonction du projet, de la ressource, de la permission demandée, de la fraîcheur des preuves et des contraintes du propriétaire. Elle ne doit pas additionner arbitrairement des méthodes en un score de confiance.

Une attestation n'est pas un grant. Un grant doit spécifier sujet, ressource, permissions, émetteur, durée, délégation éventuelle et révocation. L'interface masque ou désactive les actions non autorisées, mais le moteur valide chaque opération sensible indépendamment de l'interface.

En cas d'indisponibilité des relais NOSTR, le pair peut être découvert autrement ou la connexion peut échouer ; aucun privilège ne doit augmenter. En cas d'état de révocation trop ancien, refuser les opérations sensibles ou appliquer une fenêtre offline bornée, visible et configurable.

## 8. Frontière de responsabilité

**pAIllasse** possède identité durable et d'appareil, cryptographie, authentification, méthodes de vérification, attestations, confiance, politiques de confiance, invitations, autorisation, application des droits aux ressources, découverte NOSTR, transport, synchronisation, révocation, stockage et récupération.

**ICARE** possède exclusivement sa méthode maïeutique, ses contenus et ses règles métier. Il consomme les capacités de pAIllasse et ne réimplémente ni ne possède la plomberie technique.

## 9. Plan d'implémentation priorisé

1. **Consolider les contrats** : versionner les types Actor/Device/Session/Challenge/Attestation/Grant/Revocation et définir la migration non destructive depuis les identités actuelles.
2. **Registre d'appareils** : certification racine, enrôlement, rotation, révocation individuelle, récupération.
3. **Défis et anti-rejeu** : état consommé durable, audience, session, TTL et tests de rejeu inter-projets.
4. **Cérémonies QR/SAS** : d'abord en personne et appareil-à-appareil ; tests MITM et annulation.
5. **Parcours vidéo et canal indépendant** : adaptateurs facultatifs, appel avec consentement, liaison du code au défi, sans enregistrement.
6. **Politique et grants** : attestation séparée, droits fins, expiration, audit et révocation.
7. **UX** : demandes d'accès, fiche de validation, page appareils, explications, alternatives et accessibilité.
8. **Robustesse réseau** : WebRTC direct/TURN, reprise, fermeture sur révocation, fraîcheur offline.
9. **Audit et validation** : tests multi-navigateurs, multi-appareils, tests de sécurité, tests d'accessibilité et revue cryptographique indépendante.

### Critères d'acceptation

- Un événement NOSTR public ne donne jamais accès aux ressources.
- Une clé d'appareil différente est utilisée sur chaque appareil ; sa révocation n'affecte pas les autres.
- Un QR/SAS ancien, rejoué ou lié à une autre session est refusé.
- Une reconnaissance humaine ne crée aucun droit tant qu'un grant distinct n'a pas été émis.
- Un utilisateur comprend qui demande l'accès, quelles permissions sont sollicitées et ce qui sera partagé.
- Toutes les étapes peuvent être accomplies au clavier et avec lecteur d'écran ; des alternatives existent si caméra, audio ou biométrie sont indisponibles.
- Les échecs de relais, de réseau ou de caméra n'élèvent jamais les droits.
- La révocation ferme les nouveaux accès dès réception ; les limites offline sont explicites.

## 10. Références et briques à suivre

### Standards et protocoles
- WebAuthn Level 3 — https://www.w3.org/TR/webauthn-3/
- NIST SP 800-63B-4 — https://pages.nist.gov/800-63-4/sp800-63b.html
- WCAG 2.2 — https://www.w3.org/TR/WCAG22/
- Matrix Client-Server API, cross-signing et QR verification — https://spec.matrix.org/latest/client-server-api/
- RFC 9420, Messaging Layer Security — https://www.rfc-editor.org/rfc/rfc9420
- RFC 8827, WebRTC Security Architecture — https://www.rfc-editor.org/rfc/rfc8827.html
- RFC 8835, WebRTC Transports — https://www.rfc-editor.org/rfc/rfc8835.html
- Noise Protocol Framework — https://noiseprotocol.org/noise.html
- NOSTR NIPs — https://github.com/nostr-protocol/nips
- UCAN — https://ucan.xyz/ et https://github.com/ucan-wg/spec
- W3C DID Core — https://www.w3.org/TR/did-core/
- W3C Verifiable Credentials — https://www.w3.org/TR/vc-data-model-2.0/

### Guides d'implémentation et d'expérience
- OWASP Passkey Security Cheat Sheet — https://cheatsheetseries.owasp.org/cheatsheets/Passkey_Security_Cheat_Sheet.html
- OWASP Web Security Testing Guide, Passkeys/WebAuthn — https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/04-Authentication_Testing/12-Testing_Passkeys_and_WebAuthn
- FIDO Alliance UX Guidelines for Passkey Creation and Sign-ins — https://fidoalliance.org/wp-content/uploads/2023/05/FIDO-Alliance-UX-Guidelines-for-Passkey-Creation-and-Sign-ins.pdf
- Google Passkey UX user journeys — https://developers.google.com/identity/passkeys/ux/user-journeys
- Nextcloud Sharing / Video Verification — https://nextcloud.com/sharing/
- W3C WAI, Accessible Authentication — https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum

### Décision de sélection

Pas d'ajout massif de dépendances maintenant. Réutiliser Web Crypto, le stockage et les contrats déjà présents. Évaluer une bibliothèque spécialisée seulement pour un besoin précis (QR, WebAuthn côté serveur, UCAN ou MLS) et comparer maintenance, surface d'attaque, taille, compatibilité navigateur, licences et stratégie de migration avant adoption.


### Vérification d'une attestation liée à une session

La vérification applicative doit recevoir explicitement la clé publique de session attendue. Une attestation dont la signature est valide mais dont le défi ne correspond pas à la session courante est refusée ; l'absence de clé de session attendue est également un refus. La vérification cryptographique d'un document historique ne doit jamais être confondue avec l'autorisation d'une session active.
