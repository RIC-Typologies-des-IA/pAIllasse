# Modèle documentaire formel

Statut : modèle de domaine cible, indépendant des produits. Il formalise documents, conversations, branches, expériences, versions et droits avant l'implémentation des transitions. Les modules actuels restent des implémentations partielles ; ce document ne prétend pas que tous les invariants sont déjà garantis par le code.

## 1. Décisions structurantes

1. **Identité stable, contenu versionné.** Un document, une conversation, une configuration de harnais, un workflow ou une expérience possède une identité durable. Son contenu évolue par versions immuables et dérivations explicites.
2. **Version et espace de travail sont distincts.** Un espace de travail est mutable, personnel ou collaboratif ; une version est un instantané immuable, adressable et vérifiable.
3. **La filiation est un graphe.** Une version peut avoir plusieurs parents (fusion/assemblage) et plusieurs enfants. Une branche est une ligne de travail, pas une copie qui efface son origine.
4. **Les droits sont évalués sur des ressources et des opérations.** Ils ne sont déduits ni d'un lien, ni d'une présence, ni d'une relation de confiance.
5. **Le partage publie un instantané et éventuellement un flux de versions futures.** Ces deux portées sont distinctes et explicites.
6. **La révocation est prospective.** Elle ferme l'accès aux versions futures et aux mises à jour distantes. Elle ne détruit ni les versions déjà reçues ni la possibilité de les dériver dans son propre espace.
7. **Une expérience est un agrégat ouvert.** Elle peut combiner plusieurs types de ressources et plusieurs objectifs, sans taxonomie d'objectifs figée dans le socle.
8. **La publication d'un agrégat est atomique.** Un destinataire voit soit le manifeste complet et toutes ses dépendances incluses, soit rien ; jamais un assemblage partiel présenté comme complet.

## 2. Deux architectures examinées

### A. Objets mutables avec ACL sur l'objet

Un document ou une conversation est mis à jour en place. Les permissions sont attachées à l'objet courant ; l'historique est un journal secondaire.

Avantages : modèle simple au départ, peu de références à manipuler.

Inconvénients : ambiguïté sur les droits historiques après révocation, risques de fuite d'une nouvelle version par un abonnement à l'objet, difficulté à publier un assemblage cohérent, et dépendance de l'historique à la qualité du journal. Les copies et branches rendent la révocation rétroactive illusoire.

### B. Identités stables, versions immuables, espaces de travail et grants séparés — retenu

Les espaces de travail évoluent ; chaque point de contrôle produit une version immuable. Les branches et expériences référencent des versions exactes. Les droits décrivent les opérations permises sur une ressource, une portée de versions et une audience. Les publications créent un manifeste d'instantané.

Avantages : provenance vérifiable, comparaison et dérivation sûres, partage transactionnel, révocation prospective explicite, indépendance du format des documents.

Coût : davantage d'identifiants, de références et de métadonnées ; nécessité de définir précisément les transactions de publication, la rétention et la résolution de conflits.

**Décision : B.** Les CRDT (par exemple Yjs) restent utiles pour l'édition concurrente d'un espace de travail, mais un état CRDT mutable n'est pas à lui seul un historique de versions, une publication, ni une autorisation.

## 3. Vocabulaire canonique

| Concept | Définition |
|---|---|
| Resource | Identité stable d'un objet documentaire ou expérimental. |
| Workspace | Espace de travail mutable, personnel ou collaboratif, à partir duquel on produit des versions. |
| Version | Instantané immuable d'un état de ressource, avec schéma, empreinte, auteurs et provenance. |
| RevisionEdge | Relation de filiation : dérivation, fusion, import, conversion ou assemblage. |
| Branch | Ligne de travail nommée, ancrée sur une version ou un nœud de conversation précis. |
| Artifact | Contenu ou résultat adressable : document, message, sortie, trace, configuration, pièce jointe, table, etc. |
| Conversation | Ressource contenant un graphe de messages et d'exécutions, avec historique. |
| ConversationBranch | Branche issue d'un point précis ; elle hérite d'un préfixe figé et poursuit une trajectoire indépendante. |
| Harness | Configuration exécutable versionnée et composable : graphe de tâches et de chaînage, sélecteurs/bindings de moteurs, paramètres, prompts référencés, outils et modules algorithmiques additionnels. |
| Run | Exécution d'un harness à partir d'une entrée et d'un contexte figés ; conserve les versions effectivement utilisées et la trace. |
| Experience | Agrégat versionné et extensible de ressources, versions, branches, exécutions, objectifs et relations. |
| Publication | Opération transactionnelle qui rend un instantané ou un flux de versions accessible à une audience. |
| Grant | Autorisation traçable sur une ressource et une portée, avec permissions et conditions. |
| Acquisition | Enregistrement local des versions effectivement reçues ou rendues accessibles à un sujet. |
| Derivation | Nouvelle ressource ou version créée à partir d'une version acquise ; privée par défaut. |
| BundleManifest | Manifeste immuable d'une publication d'expérience, listant toutes les ressources et versions incluses. |

Les identifiants sont opaques et stables. Un numéro de révision est une étiquette d'ordre locale à une ressource ; il ne remplace jamais l'identifiant immuable de version ni son empreinte.

## 4. Types de ressources et formats documentaires

Le socle ne doit pas réduire un document à une chaîne Markdown.

Une version documentaire contient au minimum : identité de ressource et d'édition ; type déclaré et version de schéma ; contenu canonique ou référence de contenu ; format natif et encodage ; empreinte cryptographique ; pièces jointes et dépendances ; métadonnées de provenance et de conversion ; liens vers versions parentes ; auteur, date, outil de création et éventuelle signature.

### 4.1 Document multi-représentation

Un document peut avoir plusieurs représentations liées à la même source : PDF original ; texte extrait, Markdown ou texte structuré ; HTML, DOCX, ODT ou autre format bureautique ; tableur XLSX/ODS/CSV ; images, diagrammes, données binaires ou formats futurs.

Une représentation dérivée ne remplace jamais silencieusement le fichier source. Elle est un artefact avec son propre identifiant, sa version, son empreinte, son outil et sa provenance. La conversion PDF vers Markdown est donc un pipeline de dérivation réexécutable, pas une mutation du PDF.

Le socle doit permettre un registre de formats et d'adaptateurs : import, validation, extraction, rendu, édition, comparaison et export. Un format inconnu peut être conservé comme binaire opaque sans être interprété.

### 4.2 Édition sémantique des tableurs

Le modèle futur devra distinguer au minimum le classeur et ses feuilles ; cellules, valeurs typées, formules et styles ; plages nommées, tableaux, validations et commentaires ; dépendances entre formules ; références externes et ressources liées.

Comparer deux tableurs ne doit pas être limité à comparer leurs octets : une vue sémantique doit pouvoir expliquer les cellules et formules modifiées, tout en conservant le fichier natif exact.

## 5. Conversations, branches et harnais

Une conversation est un graphe de messages et d'exécutions, pas seulement une liste de chaînes. Le **harnais** est l'unité de configuration exécutable que l'on construit, versionne et partage pour faire fonctionner un produit sur pAIllasse. Un produit publié référence un `HarnessRelease` précis ; partager un produit revient donc à partager son harnais exécutable et ses dépendances autorisées, et non une collection de réglages volatils.

Chaque message ou exécution conserve une provenance stable. Un embranchement à un message donné fixe la version de conversation et le message source ; le préfixe hérité exact ; le parent et le point de fork ; la configuration de harnais de départ ; les documents et contextes référencés avec leurs versions exactes.

La branche peut ensuite évoluer indépendamment. Elle peut modifier le prompt système, les prompts de rôle ou le prompt utilisateur ; les paramètres d'inférence et options du modèle ; les fournisseurs, modèles et gateways ; le graphe de chaînage entre moteurs et outils ; les conditions, transformations et sorties du workflow ; les modules algorithmiques additionnels ; les documents et contextes injectés. Ces éléments constituent ensemble le harnais : ce ne sont pas des configurations indépendantes simplement juxtaposées.

La version de Harness est un instantané immuable du graphe complet et de ses paramètres, avec les références exactes et empreintes des modules algorithmiques, des prompts et des composants requis. Elle doit permettre de reconstruire la composition effective, même si les moteurs distants évoluent ensuite. Une exécution (Run) référence exactement cette version, la version de conversation source, les versions des documents et contextes effectivement injectés, les modèles réellement utilisés, les paramètres effectifs, les sorties et la trace. Un identifiant de configuration seul ne suffit pas : une exécution doit rester reproductible autant que possible.

Un changement de prompt, de paramètre, de moteur sélectionné, de liaison, d'ordre de chaînage, de condition ou de module algorithmique produit une nouvelle version de harnais, même si le document de conversation ne change pas. Une branche peut avancer avec plusieurs versions de harness et plusieurs exécutions.

Les messages hérités sont référencés, pas dupliqués comme s'ils avaient été écrits dans la nouvelle branche. Les messages propres à la branche ont leur propre identité. Une fusion éventuelle est une opération explicite qui crée une nouvelle version et enregistre ses deux parents.

## 6. Expérience comme agrégat ouvert

Une expérience peut porter des versions de documents ; conversations privées ou partagées ; branches de conversation ; versions de prompts ; configurations de harnais et workflows ; exécutions, résultats, évaluations et traces ; pièces jointes et représentations dérivées ; annotations, commentaires et décisions ; objectifs, hypothèses, questions, observations et conclusions.

La liste est extensible. Le socle ne décide pas à l'avance des objectifs d'une expérience. Il fournit un registre de types d'éléments et des relations génériques ; un produit peut ajouter ses propres types et vocabulaires sans modifier le noyau.

Une expérience n'est pas nécessairement un dossier plat : ses ressources forment un graphe. Son manifeste indique les versions exactes incluses, les liens conservés, les dépendances embarquées ou externes, et les éléments volontairement exclus.

## 7. Espaces de confidentialité et droits

Les portées ne doivent pas être modélisées par un unique booléen private/shared.

Portées de visibilité possibles : **personnelle**, accessible à un sujet ou à ses appareils autorisés ; **équipe**, accessible aux membres selon les grants et la politique de l'espace ; **publique**, publication explicite, éventuellement en lecture seule et sans données privées implicites.

La portée d'un conteneur ne rend pas automatiquement publiques toutes ses dépendances. Une ressource privée incluse dans un bundle public doit faire l'objet d'une décision explicite et d'un instantané de publication.

### 7.1 Permissions indépendantes

Le noyau définit un vocabulaire extensible :

- discover : découvrir l'existence et les métadonnées minimales ;
- read : lire une version précise ;
- derive : créer une dérivation privée depuis une version acquise ;
- annotate : ajouter des annotations dans un espace autorisé ;
- edit_workspace : modifier un espace de travail autorisé ;
- commit_version : figer une version immuable depuis cet espace de travail ;
- publish : partager une version ou ouvrir un flux de versions futures ;
- manage_access : émettre, modifier ou révoquer des grants ;
- delete_reference : retirer une référence de l'espace contrôlé, sans promettre d'effacer les copies déjà distribuées.

derive n'est équivalent ni à edit_workspace ni à commit_version sur l'original. Lire ou dériver une version ne donne pas le droit de modifier l'historique partagé.

### 7.2 Héritage hiérarchique (« poupées russes »)

Une ressource peut appartenir à un espace personnel, un espace d'équipe, un projet ou une publication publique. Les politiques sont composées par héritage de périmètre, mais l'héritage ne doit jamais élargir silencieusement un droit.

Règles de résolution :

1. Refus par défaut.
2. Les contraintes du parent et du conteneur s'appliquent aux ressources incluses.
3. Un enfant peut restreindre les droits hérités ; il ne peut les élargir sans délégation explicite de l'autorité compétente.
4. Un grant plus spécifique ne contourne pas un refus explicite ou une suspension du parent.
5. Les permissions de gestion sont séparées des permissions de contenu.
6. La visibilité publique est un grant explicite, jamais une conséquence d'un lien ou d'un emplacement.
7. L'accès à un bundle ne donne accès qu'aux versions et dépendances énumérées dans son manifeste, sauf grant distinct.

Les grants applicables sont collectés sur la ressource et ses ancêtres lorsque leur héritage est explicite (union des autorisations candidates). Ils sont ensuite bornés par l'intersection des plafonds de permissions de tous les conteneurs parents, des restrictions locales et temporelles ; tout refus explicite applicable prévaut. Un grant direct sur un enfant ne peut donc pas dépasser le plafond délégué par son parent. L'absence de grant local ne supprime pas un grant hérité. Les droits publics ne s'héritent jamais implicitement d'un conteneur privé ou d'équipe : ils exigent une publication explicite.

## 8. Partage et acquisition des versions

Un grant de partage spécifie au minimum le sujet ou l'audience (acteur, appareil, groupe, public) ; la ressource ou le bundle ; les permissions ; la portée temporelle ; la portée de version (instantané ou flux) ; les conditions de délégation éventuelles ; l'émetteur, la date, l'expiration et l'identifiant de révocation.

**Instantané :** le destinataire acquiert une version précise et les dépendances incluses. Il ne reçoit pas automatiquement les versions suivantes.

**Flux :** le destinataire peut recevoir les nouvelles versions tant que le grant est actif et que les conditions restent valides. Chaque version acquise est enregistrée avec le grant et l'instant de réception.

L'acquisition est un fait local durable : elle identifie les versions effectivement reçues. Elle n'est pas une autorisation générale sur l'objet à vie.

## 9. Révocation prospective et dérivation historique

La révocation d'un grant arrête les futures acquisitions de versions ; ferme ou invalide les abonnements et canaux distants concernés ; empêche la synchronisation de nouvelles mises à jour ; empêche les publications futures vers le sujet révoqué par ce grant.

Elle n'efface pas les versions déjà acquises ni les dérivations locales de ces versions. Elle ne restaure pas le contrôle sur les copies que le destinataire a pu exporter ou sauvegarder.

Les droits historiques conservés sont bornés aux versions acquises avant la révocation. L'ancien destinataire peut les lire, les annoter localement si son droit historique le permet, et créer une dérivation privée. Il ne peut pas écrire dans l'espace partagé d'origine, publier dans le flux révoqué, ni recevoir les nouvelles versions.

Une dérivation privée conserve la provenance (version source, auteur, date, opération) mais n'hérite pas automatiquement des grants de la source. Sa publication exige une nouvelle décision de partage. Les éléments dont l'ancien destinataire n'a jamais acquis la version restent inaccessibles après révocation.

La révocation ne peut pas garantir l'effacement de données déjà copiées. L'interface doit l'expliquer honnêtement.

## 10. Publication atomique d'une expérience

Partager une expérience composée d'éléments privés est une transaction logique unique :

1. L'auteur sélectionne les ressources et versions exactes à inclure.
2. Le système calcule la fermeture des dépendances nécessaires.
3. Chaque dépendance est classée : incluse comme instantané, référencée avec grant indépendant, remplacée par une version expurgée, ou exclue.
4. Les permissions de publication sont vérifiées pour chaque élément.
5. Un BundleManifest immuable est construit et signé ou empreinté.
6. Le contenu et les dépendances sont préparés dans un état non visible (prepared).
7. Une seule opération de commit publie le manifeste et les droits d'accès au bundle.
8. Après commit, le bundle est visible en entier ; avant commit, il n'est pas découvrable comme publication valide.

Si une dépendance manque, si un grant est insuffisant, si une version change pendant la préparation ou si le commit échoue, toute la publication échoue. Il ne faut jamais publier un bundle partiel tout en affichant qu'il est complet.

Le partage de l'instantané ne change pas la visibilité de l'original privé. Le bundle reçoit sa propre identité et sa propre politique. Le destinataire peut consulter l'expérience partagée sans obtenir automatiquement accès à l'espace personnel source ni à ses futures évolutions.

## 11. Concurrence et cohérence

- Les espaces de travail collaboratifs peuvent utiliser CRDT pour converger.
- Les versions immuables sont créées par un commit explicite à partir d'un état de travail et d'un parent attendu.
- Le commit vérifie les révisions parentes et les droits au moment de la transaction.
- Deux commits concurrents ne s'écrasent pas : ils créent deux branches ou un conflit à résoudre explicitement.
- Un identifiant de commande idempotent empêche les doubles publications lors des retries.
- Les événements de grant, acquisition, révocation, publication et dérivation sont append-only ou disposent d'une preuve d'audit équivalente.
- L'ordre local des événements n'est pas un ordre global fiable ; les décisions critiques utilisent une autorité de commit et des versions de politique explicites.
- Une panne réseau pendant la publication laisse le bundle soit non publié, soit publié avec un identifiant de commit récupérable ; jamais dans un état ambigu visible.

## 12. Contrats d'API conceptuels

Les noms sont indicatifs ; ils fixent les intentions du domaine, pas encore les signatures de code.

- createResource(kind, owner, initialWorkspace) → Resource
- checkpoint(workspace, expectedParents) → Version
- fork(sourceVersion, actor, destinationScope=personal) → Workspace
- createConversationBranch(sourceConversationVersion, sourceMessage, harnessVersion) → Branch
- checkpointHarness(branch, expectedHarnessVersion, newHarness) → HarnessVersion
- recordRun(branch, promptVersion, harnessVersion, contextVersionRefs, result, trace) → RunVersion
- publishSnapshot(versionRefs, audience, permissions) → Grant + Publication
- subscribeToFutureVersions(resource, audience, permissions) → Grant
- acquire(publicationOrVersion) → Acquisition
- revoke(grantId) → Revocation
- derive(acquiredVersion, actor, changes) → PrivateVersion
- publishExperience(experienceVersion, dependencyPolicy, audience) → BundleManifest + Grant

Chaque commande vérifie l'acteur, la politique, les versions parentes attendues et l'idempotence. Les commandes refusées n'ont aucun effet partiel.

## 13. Invariants à préserver

- Une version publiée est immuable.
- Une version a une provenance explicite, sauf création initiale.
- Un fork référence un point existant dans la lignée choisie.
- Une exécution référence les versions exactes de prompt, harness et contexte réellement utilisées.
- Une acquisition est limitée à des versions précises.
- Une révocation n'ajoute aucune nouvelle acquisition.
- Une version créée après révocation n'est pas visible via le grant révoqué.
- Une dérivation historique est privée par défaut et conserve sa provenance.
- Un grant ne peut jamais être élargi par son délégataire.
- Un bundle publié possède une fermeture de dépendances complète et un manifeste immuable.
- Une publication échouée n'expose aucun élément du bundle comme publication valide.
- Les droits du conteneur et des ressources sont composés sans élargissement implicite.
- La conversion de format crée une représentation dérivée et ne détruit pas la source.
- Une suppression de référence n'est pas présentée comme un effacement de toutes les copies.

## 14. Correspondance avec l'existant

| Existant | Rôle actuel | Écart vers la cible |
|---|---|---|
| documents/repository.js | Documents personnels à blocs, révision optimiste | Ajouter version immuable, graphe de filiation et documents partagés multi-formats. |
| chat/conversations.js | Conversations personnelles/projet, messages persistés | Séparer workspace, snapshots immuables, branches et acquisitions historiques. |
| experiments/engine.js | Branches, snapshots de configuration et runs | Unifier provenance avec les versions documentaires et de conversation. |
| inference/routing.js, workflows | Routage et graphe d'exécution | Versionner les graphes complets et conserver la configuration effective par run. |
| Yjs et sessions collaboratives | Édition concurrente et synchronisation | Les traiter comme workspace ; checkpoint versionné et politique de publication distincts. |
| access-policy.js | Grants projet et révocation | Étendre aux ressources/version bundles, aux portées snapshot/flux et à l'acquisition historique. |

Cette correspondance est une carte d'évolution, pas une affirmation de compatibilité déjà implémentée.

## 15. Phasage recommandé

1. Types de domaine et schémas versionnés : Resource, Workspace, Version, RevisionEdge, Branch, Grant, Acquisition, Publication, BundleManifest.
2. Graphe de versions immuables et commits optimistes.
3. Autorisations sur ressources et portées snapshot/flux ; journal d'acquisition et révocation prospective.
4. Adaptateurs de formats et représentations dérivées ; préserver les originaux.
5. Conversation versionnée, forks et snapshots de harness ; provenance des runs.
6. Publication atomique de bundles d'expérience.
7. Interface de gestion des versions, droits, historique, comparaison et dérivation.
8. Modèle formel exécutable et tests de propriétés, concurrence, retries et pannes.
9. Migration non destructive des documents, conversations et expériences existants.

Aucune migration destructive des données actuelles n'est requise pour introduire ce modèle. Les formats existants doivent être encapsulés ou adaptés, et non réécrits en masse.


## 16. Moteurs d'inférence attachés aux conversations de groupe

### 16.1 Deux régimes d'exécution

Une conversation personnelle utilise les moteurs et les secrets configurés par son propriétaire. Elle ne publie pas ces paramètres dans le groupe.

Une conversation de groupe référence un **pool versionné de moteurs proposés** par les participants. Un moteur n'est pas une simple chaîne d'URL : il est une capacité fournie par un pair identifié, à travers un relais pAIllasse, avec une preuve de disponibilité, un contrat d'appel et des autorisations explicites. Le pair héberge ou contrôle le point d'accès au moteur ; pAIllasse gère la découverte, le routage, la session, les droits et la traçabilité. Les secrets du fournisseur ne sont jamais répliqués dans le document de conversation.

Le pool est une ressource versionnée liée à la conversation et à sa branche. Il contient des propositions ordonnées, activables ou désactivables pendant la discussion. Exemple : A propose le moteur A pour le début ; plus tard B propose le moteur B, qui devient prioritaire pour les exécutions suivantes. Le remplacement ne réécrit jamais les exécutions passées.

### 16.2 Proposition, activation et retrait d'un moteur

Une proposition de moteur comporte au minimum :
- l'identité de son propriétaire humain et de son pair technique ;
- une référence opaque de capacité/endpoint, résolue par le relais pAIllasse ;
- les familles de tâches prises en charge (conversation, scoring, transcription, outil spécialisé, etc.) ;
- les identifiants de fournisseur et de modèle annoncés, versions/capacités et contraintes ;
- les conditions d'usage, quotas, coût éventuel et limites de contexte ;
- les permissions d'accès aux entrées et documents de la conversation ;
- un consentement explicite et révocable du propriétaire ;
- un ordre de priorité dans la politique de repli.

Les états sont distincts : proposed, validating, eligible, active, suspended, detached, revoked. « Active » signifie éligible au routage ; cela ne signifie pas connecté à cet instant. La disponibilité instantanée est un état dynamique du pair et de la capacité, distinct du cycle de vie de la proposition.

Brancher un moteur crée une nouvelle version du pool. Le débrancher le retire des sélections futures. Une révocation ferme le droit d'usage, même si le pair reste connecté. Une mise à jour de modèle, d'endpoint, de politique ou de capacité crée une nouvelle version de proposition ; elle ne change pas la provenance d'un run déjà exécuté.

### 16.3 Séquence principale et exécutions parallèles

La conversation principale est une séquence ordonnée d'étapes et de runs. À un instant donné, au plus une exécution peut faire avancer cette séquence. Le commit d'un résultat vérifie la tête attendue de la conversation (compare-and-swap) et sa clé d'idempotence.

Une exécution parallèle n'est jamais ajoutée comme une seconde réponse concurrente à la même étape principale. Elle doit d'abord créer une ConversationBranch avec un point de fork explicite et un identifiant propre. La branche peut ensuite exécuter son propre workflow et progresser indépendamment. Une fusion éventuelle est explicite et produit une nouvelle version avec les deux filiations.

Ainsi, le modèle distingue :
- l'ordre de la conversation principale ;
- l'ordre indépendant de chaque branche ;
- l'ordre des tentatives de routage à l'intérieur d'un run ;
- les sous-étapes d'un workflow (inférence, scoring, transcription, outil, validation).

### 16.4 Politique de repli et pair indisponible

Chaque tâche dispose d'une liste ordonnée de candidats. À l'instant du dispatch, pAIllasse vérifie pour chaque candidat, dans cet ordre : proposition active et non révoquée ; autorisation d'usage encore valide ; pair connecté ; synchronisation du pair suffisamment fraîche ; capacité/endpoint joignable ; compatibilité de la tâche et du modèle ; contraintes de sécurité et de politique satisfaites.

Le premier candidat éligible est réservé pour ce run. Si le candidat 1 est indisponible ou échoue avant acceptation de la requête, le routeur essaie le candidat 2, puis les suivants. La sélection effective est figée pour la tentative acceptée. Une indisponibilité n'est jamais transformée en succès fictif ni en exécution locale silencieuse.

Si aucun candidat n'est utilisable, le run reste **pending / waiting_for_engine** : il ne produit aucun résultat, ne fait pas avancer la tête principale et peut être relancé à la reconnexion, à la resynchronisation ou à l'arrivée d'un nouveau moteur. L'interface peut proposer à l'utilisateur d'attendre, de modifier explicitement l'ordre/le pool, d'annuler la demande, ou de créer une branche pour une autre expérience. Il ne faut pas basculer automatiquement vers un moteur privé ou un fournisseur externe non accepté par le groupe.

Le contrôle de disponibilité est refait au dispatch ; une simple présence dans la liste des pairs ou une ancienne synchronisation ne suffit pas. Les baux/capabilités de routage sont de courte durée et liés à une audience, une tâche, un run et une version de politique. Une panne après acceptation est une tentative échouée enregistrée ; le repli suivant est une nouvelle tentative du même run, avec une clé d'idempotence et une trace distinctes. Le protocole doit empêcher qu'une reprise réseau exécute deux fois une même tentative ou publie deux résultats principaux.

### 16.5 Trace documentaire de chaque étape effective

La trace est un artefact de première classe dans pAIllasse, append-only et lié au RunVersion. Elle doit enregistrer chaque étape, pas seulement le modèle final. Un workflow peut produire plusieurs entrées : routage, tentative, inférence, appel d'outil, résultat d'outil, scoring, transcription, validation, échec et repli.

Chaque entrée porte au minimum :
- run, branche, étape et numéro d'ordre causal ;
- type d'opération et statut (préparée, dispatchée, acceptée, terminée, échouée, annulée) ;
- acteur initiateur, propriétaire du moteur, identifiant du pair et identifiant de tentative ;
- version du pool, de la politique de routage, du harness/workflow et des prompts pertinents ;
- fournisseur, moteur, modèle et version/capacité **effectivement utilisés** ;
- horodatages, durée, code d'erreur et motif de repli, si présents ;
- empreintes/références des entrées, contextes, sorties et artefacts, avec politique de confidentialité ;
- informations de reproductibilité et de provenance, sans secrets ni clés d'accès.

Il faut distinguer les candidats examinés, les tentatives échouées et le moteur ayant effectivement produit le résultat. La provenance du résultat final référence la tentative acceptée et réussie, et non le premier moteur configuré. Si le scoring utilise un moteur différent de la génération, sa propre étape et son propre moteur sont enregistrés. La trace conserve les paramètres effectifs nécessaires à l'audit, mais ne copie pas les secrets ni les contenus privés inutiles.

Cette trace relève du socle pAIllasse. Un produit peut fournir des champs métier supplémentaires, mais ne doit pas définir son propre stockage parallèle de traces ni être l'autorité sur l'identité du pair, les permissions ou la preuve de routage.

### 16.6 Droits et consentement

Proposer un moteur ne donne pas automatiquement au groupe le droit de lui transmettre toutes les données. Le propriétaire du moteur accorde une capacité d'exécution pour une conversation/branche, des tâches, une durée et un périmètre d'entrées définis. Le groupe autorise séparément l'usage de ce moteur selon sa gouvernance. L'autorisation d'accéder à une conversation ne vaut pas autorisation d'envoyer son contenu à un moteur donné.

Le routeur doit vérifier l'intersection des droits du groupe, du propriétaire des données, du propriétaire du moteur et de la politique de la tâche. Un refus à l'un de ces niveaux rend le candidat inéligible. Les données documentaires transmises au moteur doivent être limitées aux versions acquises et aux entrées autorisées.

Le retrait ou la révocation interdit les nouveaux dispatchs. Une tentative déjà acceptée est enregistrée et suit une règle explicite de fin/annulation ; aucune nouvelle tentative ne peut être envoyée au moteur révoqué. Les traces historiques demeurent consultables selon les droits d'audit, sans exposer les secrets du fournisseur.

### 16.7 Invariants additionnels

- Une conversation de groupe référence un pool de moteurs versionné ; une conversation privée garde son routage personnel.
- Un moteur n'est éligible que si consentement, grant, état du pair, synchronisation fraîche et capacité sont valides au dispatch.
- Aucun run principal n'est lancé en parallèle avec un autre run principal.
- Toute exécution concurrente appartient à une branche distincte et ne modifie pas directement la tête principale.
- Une indisponibilité de tous les candidats laisse la demande en attente ; aucun résultat n'est inventé et la tête ne progresse pas.
- Un fallback conserve les tentatives et désigne le moteur réellement exécutant dans la trace du résultat.
- Une modification du pool s'applique aux runs suivants, jamais rétroactivement.
- Chaque sous-étape (inférence, scoring, outil, etc.) possède une trace avec son moteur effectif.
- Les secrets et jetons d'accès ne sont jamais inclus dans les versions documentaires ou les traces répliquées.


## 17. Le harnais comme unité de composition et de partage d'un produit

Le terme **harnais** désigne ici la configuration exécutable complète, et non un simple jeu de paramètres de génération. C'est l'objet de composition central du produit construit sur pAIllasse.

### 17.1 Contenu du harnais

Un `HarnessVersion` est un graphe exécutable versionné qui contient ou référence de manière immuable :

- les étapes et leur ordre causal, leurs conditions et leurs dépendances ;
- les moteurs d'inférence et capacités utilisés à chaque étape, avec leurs bindings ou leurs règles de sélection ;
- les liens de chaînage entre moteurs, outils, sous-workflows et sorties ;
- les paramètres effectifs de chaque étape et les politiques de repli autorisées ;
- les prompts et modèles de contexte utilisés par les étapes ;
- les bouts d'algorithme additionnels, transformations, fonctions de scoring, validateurs et adaptateurs ;
- les schémas d'entrée/sortie, contrats de données et versions de composants ;
- les règles d'erreur, de reprise, d'annulation et de branchement.

Les composants référencés doivent être adressables et vérifiables (identité/version/empreinte). Une référence mutable telle que « dernière version » ne suffit pas pour garantir la provenance d'un run. Les secrets et credentials restent dans les coffres/espaces privés des propriétaires de moteurs et ne sont jamais incorporés au harnais partagé.

### 17.2 Produit et publication

Un produit pAIllasse est construit autour d'un harnais publié : le `ProductRelease` référence un `HarnessRelease` exact, ainsi que les éventuelles ressources métier, textes, schémas d'interface et extensions propres au produit. Le contrat exécutable partagé est le harnais ; les éléments métier complémentaires sont liés explicitement et ne dupliquent pas le moteur d'exécution.

Partager un produit revient à publier un harnais (et sa fermeture de dépendances autorisées) sous forme d'un manifeste immuable. Le destinataire obtient le droit d'utiliser cette version, pas de modifier l'original ni d'accéder aux secrets des moteurs. Il peut créer sa propre dérivation privée, puis publier une nouvelle version avec un nouveau grant.

### 17.3 Identité des versions et reproductibilité

Chaque version de harnais possède une empreinte de composition calculée sur le graphe canonique, les versions des composants, les paramètres, les règles de routage et les algorithmes référencés. Les bindings runtime peuvent résoudre une capacité abstraite vers un pair concret ; cette résolution ne modifie pas la version du harnais. Elle est enregistrée dans la trace d'exécution.

Une mise à jour de moteur distant (fournisseur, modèle, capacité, endpoint ou version) peut nécessiter une nouvelle version du harnais si elle change la composition ou le contrat attendu. Si le harnais conserve une règle abstraite de sélection, le moteur effectivement choisi est consigné au niveau de chaque étape de run.

### 17.4 Trace : harnais effectif et résolution effective

Chaque run référence le `HarnessVersion` exact qui a été figé au démarrage, son empreinte et, si nécessaire, les versions de composants résolues. Chaque événement de trace de sous-étape conserve aussi le même identifiant de harnais effectif, ainsi que la résolution réelle de cette étape : pair, propriétaire, moteur, fournisseur, modèle, version/capacité, tentative, paramètres effectifs et empreintes des algorithmes exécutés.

Il faut donc conserver deux niveaux complémentaires :
1. **Composition déclarée** : le harnais partagé, immuable, qui décrit ce qui doit être exécuté et les règles de sélection/repli.
2. **Exécution observée** : la trace qui prouve ce qui a réellement été exécuté, par quel pair et moteur, avec quels composants et dans quel ordre.

Si A et B utilisent le même harnais partagé, leurs traces peuvent diverger parce que la résolution de capacité a sélectionné des pairs ou modèles différents. La trace ne modifie pas le harnais partagé ; elle enregistre la résolution effective. Un changement du harnais pendant un run ne modifie jamais ce run : il crée une nouvelle version, applicable aux exécutions suivantes.

### 17.5 Invariants du harnais

- Un run est lié à une seule version immuable de harnais.
- Chaque sous-étape référence le harnais effectif du run et son composant/algorithme exact.
- Les moteurs réellement utilisés sont enregistrés séparément de ceux seulement proposés ou essayés.
- Un harnais partagé ne contient aucun secret de fournisseur ou credential de pair.
- Un produit publié référence une version exacte de harnais, pas une tête mutable.
- Une dérivation de harnais est privée par défaut et ne modifie jamais la version partagée.


### 17.6 Fermeture de dépendances et manifeste de partage

La publication calcule la fermeture transitive des dépendances du `HarnessVersion`, à partir de ses composants racines. Cette fermeture comprend les prompts, algorithmes, moteurs/adaptateurs, outils, sous-workflows, schémas, contrats et ressources nécessaires à l'interprétation et à l'exécution du graphe. Une dépendance doit être dans l'un des deux états explicites suivants :

- **Embarquée** : sa version exacte et son contenu adressable sont inclus dans le manifeste publié, sous réserve d'un droit explicite de redistribution.
- **Externe** : le manifeste conserve sa référence exacte et l'identité de son autorité ; le destinataire doit posséder un grant indépendant valide pour y accéder et l'utiliser.

Une dépendance privée ne devient jamais partageable par simple inclusion dans un graphe. Si elle ne peut être embarquée et qu'aucun grant indépendant n'est disponible, la publication échoue. Il est interdit de produire un manifeste qui paraît complet mais comporte une dépendance non résolue.

Le manifeste conserve pour chaque composant : identité stable, version exacte, empreinte de contenu, type/contrat, relation de dépendance, mode embarqué ou externe, provenance et informations de licence/redistribution si applicables. Il contient également l'empreinte du graphe canonique et celle de la fermeture complète. Une référence symbolique telle que `latest`, un alias de registre ou un endpoint mutable doit être résolu avant publication ; l'alias peut être conservé comme information descriptive, jamais comme identité exécutable.

### 17.7 Revalidation, révocation et exécution

La fermeture est calculée lors de la préparation puis revalidée au commit de publication : existence, empreinte, version, intégrité, droits d'embarquement ou grants externes doivent toujours correspondre. Une modification concurrente d'une dépendance ne peut donc pas transformer silencieusement le bundle en un autre produit.

Une dépendance externe révoquée après publication ne modifie pas le manifeste historique. Le release devient non exécutable pour les nouveaux runs tant que la dépendance n'est pas de nouveau autorisée ou qu'une nouvelle version du harnais n'a pas remplacé explicitement cette dépendance. Aucun moteur, prompt ou algorithme de substitution n'est choisi silencieusement. Les runs déjà démarrés restent épinglés à leurs versions et à leur résolution initiales ; leur clôture suit la politique d'exécution enregistrée.

Une mise à jour d'une dépendance produit une nouvelle version de harnais et un nouveau manifeste. Les destinataires peuvent continuer à utiliser l'ancien release si sa fermeture embarquée reste disponible et si ses dépendances externes demeurent autorisées. Le partage d'un release n'accorde ni accès au workspace source, ni droit de modifier ses composants, ni droit de redistribuer les dépendances externes.

### 17.8 Invariants de publication du harnais

- La fermeture publiée contient toutes les dépendances transitives nécessaires, sans dépendance implicite.
- Chaque dépendance est embarquée avec droit de redistribution ou référencée comme externe avec grant indépendant.
- Le manifeste distingue clairement le contenu embarqué des références externes.
- Les empreintes et versions sont vérifiées à la préparation et au commit.
- Le destinataire ne voit que les composants embarqués et les dépendances externes auxquelles il est autorisé.
- La révocation d'une dépendance externe bloque les nouveaux runs concernés sans réécrire le manifeste ni altérer les traces historiques.
- Aucun repli vers une version ou un composant différent n'est implicite.
