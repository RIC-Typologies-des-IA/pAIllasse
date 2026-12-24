# Intégration de l'architecture Offidia dans pAIllasse

Statut : direction validée, intégration progressive. Première tranche : ergonomie de configuration des fournisseurs. Ce document consigne les décisions de conception issues de l'analyse croisée de pAIllasse, Assistant-ICARE et Offidia au 24 décembre 2026.

## 1. Vision produit

pAIllasse est une plateforme générique permettant de composer des environnements de travail et des projets collaboratifs. Ce n'est pas une application métier avec des règles uniformes.

Le socle fournit des capacités génériques ; un environnement (modèle d'application) sélectionne les capacités disponibles et définit les valeurs par défaut et la gouvernance ; un projet concret est une instance de travail créée dans cet environnement ; les utilisateurs disposent de préférences personnelles dans les limites autorisées.

pAIllasse
- Environnement Assistant ICARE : capacités, gouvernance et routes par défaut ; prompts et référentiels du produit ICARE ; projets concrets.
- Environnement Laboratoire expérimental : capacités, gouvernance et routes par défaut ; projets expérimentaux.

### Quatre niveaux de configuration

1. **Socle pAIllasse** : capacités disponibles (documents, dialogue IA, fournisseurs, transcription, scoring, expérimentations, tâches, collaboration, commentaires, historique).
2. **Environnement / modèle d'application** : capacités activées, valeurs par défaut, prompts et gouvernance réutilisable.
3. **Projet concret** : membres, documents, tâches, expériences, conversations, routes et éventuelles dérogations permises.
4. **Préférences personnelles** : affichage, modèles favoris, fournisseurs personnels et conversations privées lorsque la gouvernance les autorise.

Les valeurs héritées doivent indiquer leur provenance et l'autorité habilitée à les modifier. Éviter les cascades opaques.

## 2. Gouvernance : ne pas figer le privé ou le partagé

La visibilité des conversations n'est pas un simple choix d'interface. Elle engage les droits d'accès, la persistance, la réplication, l'historique, la traçabilité et la publication.

Le socle doit permettre des politiques par environnement et projet, notamment :

- conversations IA : désactivées, personnelles, partagées ou hybrides ;
- documents : privés, partagés ou mixtes ;
- fournisseurs : personnels, projet ou organisation ;
- configuration des moteurs : administrateur, responsable de projet ou utilisateur ;
- modification documentaire par IA : lecture seule, autorisation préalable ou automatique ;
- exécution d'outils : interdite, autorisée ou soumise à validation ;
- membres : lecture, contribution ou administration ;
- historique : personnel, partagé ou archivé ;
- publication des résultats : libre ou soumise à validation.

Exemple Assistant-ICARE : espace collectif, conversations communes, référentiel partagé et fournisseurs gérés au niveau projet/organisation.

Exemple laboratoire : conversations personnelles par défaut, expériences partagées, puis publication explicite d'un extrait ou d'un résultat comme artefact du projet. Une conversation privée ne devient jamais partagée implicitement.

## 3. Ce que l'analyse d'Offidia apporte

Dépôt étudié : https://github.com/cr545l/offidia (licence MIT ; conserver les notices de licence pour tout code éventuellement repris).

### Fournisseurs et chat

Les fichiers principaux sont src/js/ai-providers.js, src/js/ai-chat.js et src/js/ai-chat-panel.js.

Idées d'ergonomie et comportements à réutiliser après isolation :

- fournisseurs nommés et presets (OpenAI, OpenRouter, Anthropic, Ollama, LM Studio) ;
- distinction claire entre protocole Anthropic et API OpenAI-compatible ;
- URL configurable pour les moteurs locaux ;
- test explicite de connexion, erreurs lisibles et délais adaptés aux moteurs locaux ;
- découverte des modèles et présentation de leurs capacités ;
- distinction entre capacité annoncée, capacité déduite et capacité réellement testée ;
- panneau de chat flottant ou ancré, redimensionnable, historique et création rapide d'une nouvelle conversation ;
- contexte explicite (pages sélectionnées, pièces jointes/références), streaming et arrêt ;
- droits d'action visibles : lecture seule, confirmation avant modification ou autorisation dans la conversation ;
- actions IA contextualisées sur une sélection ou un document.

Offidia conserve actuellement ses paramètres IA et ses conversations dans localStorage. Ce stockage local n'est pas un modèle à reprendre : pAIllasse doit continuer à utiliser son coffre chiffré et son stockage namespacé.

### Documents et éditeur

Offidia est une application complète, pas un paquet d'éditeur directement importable. Son build assemble des fragments JavaScript dans une IIFE et un scope global ; l'extraction exige une séparation explicite des contrats.

Les sources intéressantes sont notamment :

- src/js/core-model.js, src/js/core-fileformat.js, src/js/block-registry.js ;
- src/js/edit-input.js, src/js/edit-block-ops.js, src/js/edit-paste.js, src/js/edit-keys.js ;
- src/js/comments.js et les modules de blocs/tableaux ;
- src/js/ai-chat-panel.js et src/js/ai-chat.js.

Le modèle de blocs, les commandes d'édition, le menu de commandes, les tableaux, les callouts, les toggles, les médias et les interactions de commentaires sont des références de conception. Ne pas importer le format propriétaire offidia/notes comme format canonique pAIllasse.

### Commentaires et collaboration

Offidia propose des commentaires de page, de bloc et inline. Les marqueurs inline intégrés au HTML sont fragiles comme identité durable d'annotation. pAIllasse doit privilégier des ancres sémantiques stables (document, bloc, portion de texte, éventuellement cellule/propriété), indépendantes du DOM.

La synchronisation P2P d'Offidia fusionne des snapshots/pages et ne constitue pas une coédition CRDT caractère par caractère. Ne pas remplacer le prototype Yjs/RTC de pAIllasse par cette synchronisation. Les indications d'état de synchronisation peuvent en revanche inspirer l'UX.

## 4. Ce que pAIllasse possède déjà et doit conserver

La branche architecture/product-config-and-boundaries dispose déjà d'un runtime PWA générique, d'un contrat product.json, du stockage IndexedDB namespacé, du coffre AES-GCM, de fournisseurs directs et Gateways, de routes d'inférence par tâche, de la découverte de modèles, du scoring générique, de la transcription audio, d'expérimentations/branches, d'opérations textuelles, d'ancres d'annotation et d'un prototype de collaboration Yjs/WebRTC/Nostr.

Fichiers de référence :

- src/inference.js, src/inference/configuration.js, src/inference/scoring.js ;
- public/inference-ui.js, src/security/credential-vault.js ;
- src/product-config.js, schemas/product.schema.json ;
- src/text-annotations.js, src/documents/text-operations.js ;
- src/collaboration/*, src/storage/*.

La transcription existe déjà dans src/inference.js (conversion WAV et appel transcription). Le travail restant porte sur son intégration homogène dans les routes, les capacités et l'interface, pas sur la réécriture de cette fonctionnalité.

**Décision : conserver les services et contrats pAIllasse. Reprendre progressivement l'ergonomie et les comportements utiles d'Offidia au-dessus de ces contrats.** Ne pas dupliquer un second magasin de secrets, un second système de providers ou un second moteur de chat.

## 5. Architecture cible des conversations et documents

Le chat doit être un service transversal indépendant de l'éditeur et des providers. Il consomme une route de tâche pAIllasse et un contexte déclaré ; il ne possède ni la configuration des credentials ni la persistance documentaire.

Les conversations doivent être des objets identifiés, distincts des appels d'inférence, des résultats et des modifications documentaires :

- conversation : identité, propriétaire, portée (personnelle/projet), visibilité, politique applicable, titre et dates ;
- message : rôle, contenu, pièces jointes/références, provenance et état ;
- appel d'inférence : tâche, route résolue, modèle, paramètres et trace ;
- action proposée/exécutée : outil, portée, demande d'autorisation, décision et résultat ;
- publication : création explicite d'un artefact partagé à partir d'un contenu personnel.

Le modèle de documents doit rester indépendant du transport collaboratif. L'éditeur émet des transactions/événements ; un adaptateur de collaboration les réplique. L'éditeur ne connaît ni WebSocket, ni WebRTC, ni Nostr, ni les fournisseurs d'inférence.

Ne pas trancher prématurément Markdown canonique contre modèle de blocs : prototype et tests round-trip nécessaires (tableaux, commentaires, import/export, édition hors ligne et modifications concurrentes).

## 6. Décisions de non-régression et données

- Ne pas modifier ni supprimer automatiquement les données historiques.
- Ne pas adopter le format Offidia comme format canonique.
- Ne pas migrer les conversations ou credentials Offidia dans pAIllasse.
- Ne pas déplacer les données personnelles dans un espace projet par défaut.
- Une conversation privée ne devient partagée qu'à la suite d'une action explicite et traçable.
- Les changements de schéma persisté doivent être additifs, versionnés et testés avec des fixtures antérieures.
- Préserver les clés et magasins IndexedDB existants ; les migrations futures devront être idempotentes, réversibles lorsque possible et accompagnées d'un rapport.

La priorité est un socle propre. Une compatibilité historique raisonnable est souhaitable, mais ne doit pas imposer des abstractions permanentes au nouveau modèle.

## 7. Plan d'intégration par tranches

### Tranche 1 — ergonomie des fournisseurs (en cours)

- presets explicites et configurables ;
- ajout guidé de fournisseurs ;
- vérification d'accès au catalogue des modèles ;
- découverte de modèles conservant le routage par tâche et le coffre pAIllasse ;
- tests unitaires des presets et tests navigateur du parcours de configuration.

Cette vérification de catalogue confirme l'accès à l'endpoint de modèles ; elle ne prétend pas prouver que chaque capacité du modèle fonctionne.

### Tranche 2 — capacités des modèles

- normaliser les capacités observées : chat, outils, vision, streaming, contexte, transcription, embeddings ;
- indiquer la provenance : annoncée par le fournisseur, déduite, testée en direct ou inconnue ;
- ne jamais considérer une capacité inconnue comme garantie ;
- isoler les résultats de détection dans un cache versionné, sans secrets et sans casser les configurations existantes.

### Tranche 3 — expérience de chat

- création et historique de conversations ;
- sélection de route/modèle compatible avec les tâches pAIllasse ;
- streaming, arrêt, erreurs et contexte documentaire ;
- actions IA contextualisées et consentement explicite ;
- conversation personnelle et conversation de projet sans imposer une politique globale.

### Tranche 4 — environnement et projet

- manifeste/version d'environnement ;
- héritage contrôlé des capacités, routes et politiques ;
- gouvernance des membres, documents, conversations et publications ;
- Assistant-ICARE comme premier environnement configuré, sans logique ICARE dans le runtime générique.

### Tranche 5 — documents et édition riche

- prototype de modèle documentaire et commandes d'édition ;
- sélection, blocs, tableaux, commentaires et ancres stables ;
- adaptateur CRDT séparé ;
- tests round-trip et non-régression avant adoption de données.

## 8. Alternatives écartées

1. **Copier Offidia en bloc** : rejeté, car cela importerait une application complète, son modèle de données, son stockage local et son architecture globale.
2. **Intégrer Offidia dans une iframe** : rejeté, car cela séparerait les espaces, les données, le contexte et la collaboration.
3. **Remplacer les providers pAIllasse par ceux d'Offidia** : rejeté, car pAIllasse possède déjà routage par tâche, Gateways et coffre chiffré.
4. **Faire dépendre le chat de l'éditeur** : rejeté, car le dialogue doit pouvoir exister dans un espace sans document et rester indépendant du moteur documentaire.
5. **Imposer un chat privé ou partagé partout** : rejeté ; la politique appartient à l'environnement et au projet.

## 9. Critères d'acceptation de l'intégration

- pAIllasse reste exécutable sans Offidia.
- Les fournisseurs continuent d'utiliser le coffre chiffré pAIllasse ; aucun secret n'est ajouté au manifeste ou aux paramètres ordinaires.
- Les routes par tâche, Gateways, scoring et transcription restent disponibles.
- Un changement d'ergonomie ne change pas le sens des configurations persistées existantes.
- La découverte et les tests n'envoient les credentials qu'à l'endpoint du fournisseur concerné.
- Les capacités sont affichées avec leur niveau de preuve.
- Les données personnelles, les données projet et les traces techniques restent séparées.
- Les politiques privées/partagées sont testées au niveau données et autorisation, pas seulement au niveau interface.
- Assistant-ICARE reste un produit configuré, jamais une dépendance du runtime.

## 10. Capacités des modèles : provenance et preuve

Les capacités de catalogue sont évaluées en trois états : **confirmée**, **non prise en charge** ou **inconnue**. Une absence de métadonnée reste inconnue ; le nom du modèle ne sert jamais de preuve.

Les métadonnées de catalogue peuvent confirmer certaines capacités lorsque le fournisseur expose explicitement les champs correspondants (`supported_parameters`, `architecture.input_modalities`, `type`, `labels` ou `capabilities`). Les résultats gardent leur provenance.

L'appel d'outil est vérifié séparément par une action manuelle explicite. Le test envoie une courte requête au modèle et ne considère la capacité comme confirmée que si un véritable appel d'outil revient. Le test peut consommer quelques tokens et demande donc confirmation.

Les capacités sont calculées à la volée à partir du catalogue ou d'un test explicite. Le test d'appel d'outil est maintenant disponible dans l'interface, demande confirmation et ne modifie aucune donnée persistée. Elles ne sont pas ajoutées au schéma de configuration d'inférence et ne modifient aucune donnée utilisateur existante.


## 11. Architecture du chat : conversations, messages et gouvernance

L'architecture de chat reprend les bonnes idées d'Offidia (historique, création rapide, streaming, contexte explicite et actions contextualisées) sans reprendre son stockage localStorage ni l'attacher à une page documentaire.

pAIllasse distingue les métadonnées d'une conversation de ses messages. Le magasin `conversations` porte l'identité, le produit, la portée, la visibilité, le propriétaire et les dates. Le magasin `messages` référence `conversationId` et conserve le rôle, le contenu, l'état, le modèle et la provenance de l'appel.

La portée et la visibilité sont deux dimensions distinctes :

- `scope: personal` implique `visibility: private` et aucun `projectId` ;
- `scope: project` exige un `projectId` et peut être privé (fil personnel rattaché à un projet) ou partagé (`visibility: project`) ;
- une conversation personnelle n'est jamais publiée implicitement ;
- une conversation de projet partagée exige la politique correspondante et la permission `write` lors de sa création ;
- la lecture et l'écriture d'un fil partagé exigent respectivement les permissions projet `read` et `write`.

Le modèle ne fournit aucun défaut de portée ni de visibilité : la politique de l'environnement/projet doit autoriser explicitement les combinaisons. La politique projet est une restriction de la politique d'environnement : elle peut retirer des portées ou visibilités, jamais les élargir ni changer la tâche d'inférence autorisée. L'interface ne doit pas déduire une politique à partir du type d'application. Les permissions projet transmises au domaine doivent provenir d'une autorisation vérifiée par `authorizeProjectPeer`, jamais d'un état de formulaire ou d'une valeur déclarée par l'interface.

Le produit pAIllasse active actuellement les conversations personnelles privées. Le modèle prend en charge les fils de projet privés ou partagés, mais leur réplication entre pairs n'est pas encore raccordée : les déclarer dans une politique ne suffit donc pas à les rendre collaboratifs dans l'interface actuelle.

La migration IndexedDB v1 → v2 ajoute le magasin de conversations et l'index `messages.conversationId`. Les anciens messages restent intacts ; aucun contenu existant n'est converti.

Le panneau de chat et l'historique visuel sont maintenant raccordés à ces contrats. Le streaming OpenAI-compatible et Anthropic est fourni par un adaptateur commun ; les conversations personnelles sont disponibles dans le produit pAIllasse. Le raccordement des fils partagés à la réplication collaborative, les actions/outils et le contexte documentaire restent des étapes distinctes.
