# Contrat d'expérimentation et de workflow

Statut : moteurs de branches expérimentales et d'exécution de workflows implémentés. L'éditeur visuel et les écrans de laboratoire seront extraits dans une étape distincte.

## Expérimentations

Le module `browser/src/experiments/engine.js` fournit des fonctions pures pour :

- créer et figer un instantané de configuration ;
- créer une branche à partir d'un nœud de conversation ;
- conserver le contexte, les documents, le workflow, le modèle et les paramètres associés à cette branche ;
- enregistrer les exécutions, leurs traces et leurs résultats ;
- calculer la filiation entre branches ;
- comparer deux exécutions ;
- supprimer un sous-arbre de branches ou un nœud de conversation avec ses descendants.

Les données sont génériques. Les scores sont des dictionnaires indexés par les identifiants de critères du produit. La comparaison calcule des deltas pour les valeurs numériques et des changements explicites pour les valeurs booléennes ou catégorielles. Aucun identifiant de dimension n'est réservé.

Le moteur conserve les propriétés supplémentaires d'un état expérimental lors de sa normalisation afin de ne pas jeter silencieusement les extensions historiques.

### Stockage

- Clé : `experiments:<projectId>`
- Portée : `productId + projectId`
- Chargement : `loadExperimentState(db, productId, projectId)`
- Sauvegarde : `saveExperimentState(db, productId, projectId, state)`

L'adaptateur de reprise ICARE copie les enregistrements historiques vers ce magasin sans réécrire leur payload.

## Workflows

Le module `browser/src/workflows/engine.js` valide et exécute un graphe de tâches versionné.

Types génériques disponibles :

- `score` : produit un `ScoreReport` ;
- `model` : produit une `LLMResponse` ;
- `tool` : produit un `ToolResult` ;
- `transform` : produit du texte ;
- `condition` : produit un booléen ;
- `output` : produit le résultat final.

Le validateur vérifie les identifiants, les transitions, le point de départ, les références et la compatibilité des types entre les nœuds. L'exécuteur applique une limite d'étapes, détecte les boucles et conserve une trace d'exécution. Les nœuds désactivés restent dans la définition et sont simplement ignorés à l'exécution.

Un nœud LLM ne reçoit les sorties de scoring que si elles figurent explicitement dans sa propriété `include`. Calculer un score et l'injecter dans le contexte du modèle sont deux opérations distinctes.

### Stockage

- Clé : `workflow:<projectId>`
- Portée : `productId + projectId`
- Chargement : `loadWorkflow(db, productId, projectId, fallback)`
- Sauvegarde : `saveWorkflow(db, productId, projectId, workflow)`

Le workflow par défaut est une définition générique score → modèle → score → sortie. Le produit peut fournir ses propres critères et exécuteurs.

## Frontière produit

Le moteur ne contient ni la méthode maïeutique, ni les cinq dimensions ICARE, ni leurs libellés, ni leurs consignes. Le produit fournit :

- ses critères de scoring ;
- ses profils et fournisseurs d'inférence ;
- ses outils autorisés ;
- ses prompts et documents ;
- son workflow par défaut.

Le moteur reçoit ces capacités par ses exécuteurs et ses instantanés de configuration.

## Limites de cette étape

L'éditeur graphique de workflows, l'interface d'arborescence des expériences, la bibliothèque de prompts et le rendu des comparaisons ne sont pas encore raccordés à ces moteurs. Cette PR extrait le cœur métier et ses contrats de stockage ; l'interface viendra ensuite.

### Appels fournisseur et reprise après interruption

Chaque appel de fournisseur est précédé d'un checkpoint durable de l'élément en cours (`inFlightItemId`), écrit dans la même transaction IndexedDB que l'état du Run. Le checkpoint du résultat efface cet état en enregistrant la réponse. Le Run possède aussi un identifiant d'exécution qui sert de bail : toute réponse tardive provenant d'un ancien onglet est rejetée si un autre onglet a récupéré le Run.

Si le navigateur disparaît pendant un appel, le résultat de cet élément est **indéterminé** : le fournisseur a peut-être accepté la requête, même si pAIllasse n'a pas reçu ou persisté la réponse. La récupération déplace l'élément en état indéterminé et bloque toute reprise automatique. L'utilisateur doit autoriser explicitement une nouvelle tentative après avertissement du risque de doublon ou de facturation en double. Les autres éléments déjà checkpointés restent conservés.

Ce mécanisme garantit qu'une interruption ne déclenche pas silencieusement une seconde requête. Il ne prétend pas fournir une exécution exactement-une-fois : celle-ci dépendrait d'une prise en charge contractuelle des clés d'idempotence par chaque fournisseur, qui n'est pas supposée par le registre générique actuel.
