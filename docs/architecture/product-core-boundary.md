# Frontière d'architecture entre le socle et les produits

Statut : décision d'architecture pour les évolutions du modèle expérimental et de l'intégration des produits.

## Décision

pAIllasse est un moteur générique d'expérimentation et de collaboration. Un produit spécialisé, par exemple Assistant ICARE, fournit une méthode et une expérience éditoriale au moyen d'un contrat déclaratif versionné et d'extensions explicitement autorisées.

La dépendance va du produit vers les contrats et capacités du socle. Le socle ne dépend jamais du code, du vocabulaire ou des données métier d'un produit.

Cette décision s'applique même lorsque les dépôts sont temporairement imbriqués, fusionnés ou en cours d'extraction : l'organisation physique des fichiers ne modifie pas la propriété logique des responsabilités.

## Les trois configurations à ne pas confondre

### 1. Descripteur de produit

Identifie le produit et décrit comment le socle doit le présenter et quelles capacités génériques il utilise.

Exemples de propriétés :
- identifiant et version du produit ;
- identité éditoriale et ressources statiques ;
- capacités autorisées ;
- profils d'inférence par défaut et références non sensibles vers les credentials ;
- déclarations de prompts, workflows, politiques et extensions.

Le descripteur est une entrée externe validée par le chargeur de produit. Il ne contient pas de code exécutable ni de secret. Sa version de schéma est distincte de sa version de produit.

Propriétaire : dépôt du produit pour son contenu ; pAIllasse pour le schéma, le chargeur, la validation et le runtime.

### 2. Configuration expérimentale

Décrit une condition méthodologique que l'on souhaite appliquer et comparer dans une expérience.

Exemples génériques :
- références aux prompts ou aux ressources méthodologiques ;
- paramètres de workflow ;
- sélection de capacités de scoring ;
- profils et paramètres d'inférence souhaités ;
- paramètres métier opaques fournis par une extension déclarée.

Une configuration expérimentale a une identité logique et des révisions immuables. Deux configurations peuvent coexister sans relation de remplacement. Une révision de configuration est toujours interprétée dans le contexte du produit et de l'expérience qui la déclarent.

Propriétaire : pAIllasse pour l'identité, les révisions, la validation structurelle générique, la provenance et le stockage ; le produit pour la définition et l'interprétation de ses champs méthodologiques spécifiques.

### 3. Environnement effectif d'exécution

Décrit ce qui a réellement été exécuté, indépendamment de ce qui était souhaité dans la configuration.

Il est capturé par le Run :
- fournisseur et identifiant/version de modèle effectifs ;
- paramètres réellement transmis et paramètres résolus ;
- version du runtime et des capacités ;
- outils et versions réellement invoqués ;
- sorties d'outils enregistrées, erreurs, substitutions et dégradations ;
- références non sensibles vers les profils d'accès, jamais les secrets.

Le Run conserve les révisions exactes du protocole, de la configuration et du dataset. Les informations effectives sont des faits d'exécution, pas une réécriture de la configuration.

Propriétaire : runtime pAIllasse pour la capture technique ; extension produit pour les observations métier qu'elle produit.

## Modèle de responsabilité

| Objet / capacité | Propriétaire | Ce que l'autre côté ne doit pas faire |
|---|---|---|
| Produit et descripteur | Produit pour le contenu ; pAIllasse pour le contrat et le chargeur | Le socle ne choisit pas les méthodes du produit |
| Expérience, hypothèses, objectifs | Modèle générique pAIllasse ; contenu spécialisé fourni par le produit | Le socle ne donne pas de sens métier à une hypothèse |
| Configuration expérimentale | pAIllasse pour versions et cycle de vie ; produit pour son schéma d'extension | Le produit ne contourne pas le moteur de révision |
| Dataset et provenance | pAIllasse | Le produit ne modifie pas rétroactivement une révision figée |
| Protocole expérimental | pAIllasse pour le protocole de comparaison ; produit pour les règles métier déclarées | Le socle n'invente pas les critères scientifiques |
| Run et environnement effectif | pAIllasse | Le produit ne réécrit pas les faits d'exécution |
| Évaluation | pAIllasse pour le conteneur, l'identité, les liens et la provenance ; produit pour les rubriques métier | Le socle ne connaît pas les dimensions ICARE |
| WorkSession | pAIllasse pour collaboration, présence, persistance et fermeture | Le produit ne remplace pas le moteur collaboratif |
| UI et identité institutionnelle | pAIllasse pour le shell RIC ; produit pour les textes et parcours métier déclaratifs | Le produit ne remplace pas l'identité institutionnelle |
| Adaptateur de domaine | Produit | Le socle n'importe jamais l'adaptateur |
| Inférence, transport, stockage, sécurité | pAIllasse | Le produit ne réimplémente pas ces infrastructures |

## Carte des modules cible

```text
browser/src/
  app/                    # composition du shell et cycle de vie PWA
  products/               # contrat, chargement, validation, registre de capacités
  inference/              # contrats de tâches, adaptateurs fournisseurs, routage
  experiments/
    model/                # entités, révisions, invariants et transitions pures
    application/          # cas d'usage et orchestration
    persistence/          # adaptateur IndexedDB atomique
    adapters/             # import/export et compatibilité des formats historiques
  datasets/               # manifeste, contenus, empreintes et dérivations
  workflows/              # modèle et moteur génériques
  collaboration/          # transport, CRDT, présence et permissions techniques
  workspace/              # documents de travail et profils personnels
  extensions/             # interfaces et registre, sans chargement de code arbitraire

Assistant-ICARE/
  product/                # descripteur et ressources ICARE
  domain/                 # référentiel, concepts et règles ICARE
  prompts/                # prompts métier
  evaluations/            # critères, rubriques et interprétation métier
  workflows/              # définitions de workflow ICARE
  adapter/                # adaptation explicite vers les contrats pAIllasse
  runtime/                # composants propres au déploiement ICARE, hors socle PWA
```

Cette carte est une cible logique, pas une instruction de déplacer immédiatement tous les fichiers. Les déplacements physiques ne sont faits qu'après identification des consommateurs et des formats persistés.

## Dépendances autorisées

```text
UI générique ───────────────┐
Adaptateur produit ─────────┼──> contrats publics pAIllasse
Descripteur produit ────────┘

Application expérimentale ──> modèle expérimental pur
Application expérimentale ──> ports de persistance / inférence / collaboration
Adaptateurs pAIllasse ──────> IndexedDB, fournisseurs, transport navigateur

Modèle expérimental pur ────> aucun module UI, produit, navigateur ou fournisseur
```

Les extensions sont invoquées au travers d'interfaces enregistrées et versionnées. Les données propres à une extension sont conservées dans un espace de noms explicite et validées par son adaptateur. Le noyau peut les transporter et les hacher sans interpréter leur sémantique.

## Contrat d'extension de domaine

Un adaptateur produit doit déclarer :
- un identifiant stable d'extension et une version ;
- les versions de contrat pAIllasse compatibles ;
- les schémas de validation de ses données ;
- les capacités génériques qu'il utilise ;
- les fonctions métier autorisées (préparation, validation, évaluation, rendu) ;
- les règles de compatibilité et de migration de ses propres données.

Une extension ne reçoit que les données et capacités nécessaires à son opération. Elle n'accède pas directement aux magasins IndexedDB internes, au journal collaboratif ni aux secrets. Les références de credentials sont résolues par le service d'inférence au dernier moment.

Les données d'extension sont stockées sous une enveloppe namespacée, par exemple `extensions["org.ric.icar"]`. Le modèle générique ne branche jamais sur cet identifiant et ne teste jamais les propriétés internes de l'extension.

## Flux d'exécution de référence

1. Le chargeur valide le descripteur du produit et ses extensions.
2. L'application crée ou ouvre une expérience dans l'espace produit/projet.
3. Les configurations concurrentes sont créées et révisées indépendamment.
4. Un protocole fige les révisions de l'expérience, des configurations et du dataset.
5. Le planificateur crée un Run pour chaque combinaison déclarée.
6. Le runtime résout les profils et captures l'environnement effectif sans modifier les snapshots.
7. Le Run produit des artefacts et des traces ; l'évaluation est un objet distinct.
8. Les comparaisons agrègent les évaluations sans modifier les Runs.
9. Une WorkSession peut produire un dataset figé ou une proposition de nouvelle configuration.

## Adaptateurs de transition déjà présents

Le dépôt pAIllasse contient encore des adaptateurs explicitement hérités d'Assistant ICARE :
- `browser/src/storage/legacy-icare-migration.js` ;
- `browser/src/workspace/legacy-icare-backup.js` ;
- les tests et le routage d'initialisation qui garantissent que la récupération historique ne s'exécute que pour le produit ICARE.

Ils sont tolérés comme ponts de migration, pas comme capacités du domaine générique. Ils ne doivent être importés ni par le noyau expérimental, ni par les moteurs génériques. À terme, leur propriété doit rejoindre l'adaptateur de migration du produit Assistant ICARE ; pAIllasse ne conservera que le port générique d'import/versionnement. Leur retrait exige un inventaire des données déjà migrées et un test de restauration, pas une suppression opportuniste.

## Migration et coexistence

La stratégie détaillée de migration est décrite dans [le contrat de migration du moteur historique](legacy-experiment-migration.md). Le moteur historique `browser/src/experiments/engine.js` représente des branches de conversation et des snapshots. Il reste un adaptateur de l'expérience conversationnelle historique ; il n'est pas le propriétaire des nouvelles identités de configuration, dataset, protocole et Run.

Le nouveau modèle formel est persisté séparément. La migration doit :
- conserver les clés et payloads historiques ;
- importer les branches comme des objets de session/interaction avec provenance explicite ;
- ne créer une ConfigurationRevision que lorsqu'un snapshot historique contient les éléments nécessaires ;
- marquer les informations absentes comme inconnues plutôt que les inventer ;
- produire un rapport de migration et une empreinte de source ;
- être idempotente et ne jamais supprimer la source ;
- permettre de comparer les nombres d'objets, références et empreintes avant/après.

Aucune conversion ne doit assimiler automatiquement un ancien `branchId` à un `experienceId`, ni un ancien `configurationSnapshot` à une configuration produit.

## Conséquences

- Les changements méthodologiques ICARE se font dans Assistant-ICARE et ses ressources, sans ajouter de branchement ICARE dans pAIllasse.
- Les évolutions du cycle de vie expérimental, des datasets, des runs et de la provenance se font dans pAIllasse.
- Une nouvelle méthode spécialisée peut être testée sans changer le noyau.
- La frontière est vérifiable par des tests d'architecture qui interdisent les imports du domaine produit dans le noyau et les dépendances du noyau vers le navigateur.
- La stabilité du contrat public compte davantage que la stabilité des chemins de fichiers internes.

## Alternatives écartées

1. **Tout intégrer dans pAIllasse** : simple au départ, mais le socle accumulerait des règles métier et deviendrait indissociable d'ICARE.
2. **Faire du produit un plugin JavaScript arbitraire** : expressif mais ouvre une frontière d'exécution, de sécurité, de version et de persistance trop large.
3. **Faire de chaque produit un fork de pAIllasse** : permet des adaptations rapides mais provoque des divergences de moteur, de sécurité et de stockage.
4. **Décision retenue : contrats déclaratifs + adaptateurs métier explicitement enregistrés**. Le noyau reste générique et l'adaptation métier reste localisée.

## Risques à suivre

- Le schéma d'extension doit être versionné et validé, sinon le noyau transporte des données incohérentes.
- Les snapshots doivent identifier la version du descripteur et des extensions nécessaires à leur interprétation.
- Les anciens snapshots incomplets ne doivent pas être convertis en conditions expérimentales supposées.
- Les modules historiques doivent être migrés progressivement ; un renommage prématuré n'améliorerait pas la séparation fonctionnelle.
