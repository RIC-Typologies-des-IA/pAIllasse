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
| Harness | Configuration versionnée de l'exécution : prompts, paramètres, modèles, fournisseurs, outils et graphe de routage. |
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

Une conversation est un graphe de messages et d'exécutions, pas seulement une liste de chaînes.

Chaque message ou exécution conserve une provenance stable. Un embranchement à un message donné fixe la version de conversation et le message source ; le préfixe hérité exact ; le parent et le point de fork ; la configuration de harnais de départ ; les documents et contextes référencés avec leurs versions exactes.

La branche peut ensuite évoluer indépendamment. Elle peut modifier le prompt système, les prompts de rôle ou le prompt utilisateur ; les paramètres d'inférence et options du modèle ; les fournisseurs, modèles et gateways ; le graphe de chaînage entre moteurs et outils ; les conditions, transformations et sorties du workflow ; les documents et contextes injectés.

La version de Harness est un instantané immuable du graphe complet et de ses paramètres. Une exécution (Run) référence exactement cette version, la version de conversation source, les versions des documents et contextes effectivement injectés, les modèles réellement utilisés, les paramètres effectifs, les sorties et la trace. Un identifiant de configuration seul ne suffit pas : une exécution doit rester reproductible autant que possible.

Un changement de prompt ou de chaîne produit une nouvelle version de harness, même si le document de conversation ne change pas. Une branche peut avancer avec plusieurs versions de harness et plusieurs exécutions.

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
