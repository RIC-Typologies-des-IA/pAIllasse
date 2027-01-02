# Intégration du modèle formel dans les parcours utilisateur

Statut : première tranche UI implémentée (sélection explicite de projet, création d'Experience, démarrage et clôture de WorkSession). Les interfaces de configuration, dataset, protocole, Runs et migration guidée restent à construire.

## État constaté dans le code

- `app.js` expose le chat, l'espace de documents personnels et l'espace d'expériences.
- `chat-workspace.js` est le principal écran métier et gère des conversations personnelles locales.
- `experiments/engine.js` conserve le modèle historique branches/runs, et aucun écran actuel ne l'utilise directement.
- Le stockage possède déjà des opérations de projets, mais l'application ne propose pas encore de sélecteur ni de gestionnaire de projets.
- Le descripteur produit déclare déjà `capabilities.experiments`. Cette capacité doit contrôler l'exposition des parcours, pas injecter de logique métier.
- Le store formel exige un couple `productId` / `projectId`. Il ne faut pas inventer silencieusement un projet global pour contourner l'absence de sélecteur.

## Décision : le projet est un contexte explicite

Deux approches ont été examinées :

1. **Projet implicite par défaut** : l'application crée ou choisit automatiquement un projet local. Cela réduit le nombre d'étapes mais cache le périmètre de stockage et rend les collaborations ou migrations futures ambiguës.
2. **Projet explicite** : l'utilisateur choisit un projet existant ou en crée un avant d'ouvrir ses expériences. Le projet est visible dans la navigation et reste la clé de portée du store formel.

La seconde approche est retenue. Le coût UX est limité à une sélection initiale, tandis que le périmètre de persistance, de partage et de migration reste intelligible. Aucun identifiant de projet ne sera dérivé d'un nom de produit ou d'une conversation.

## Parcours cible

### 1. Sélection du projet

Le shell fournit un contexte projet. Pour la première tranche, les projets peuvent rester locaux au produit ; le contrat de stockage existant est réutilisé. Le sélecteur doit afficher le projet actif et permettre d'en créer un. L'identifiant stable du projet, et non son nom, est transmis aux services.

### 2. Liste et création d'expériences

Dans un projet :
- lister les expériences formelles ;
- créer une expérience avec un titre et une première révision ;
- afficher ses révisions et ses sessions de travail ;
- ne jamais créer automatiquement une expérience à partir d'une conversation ou d'une branche historique.

### 3. Sessions de travail

Une WorkSession est un contexte de travail rattaché à une Experience. L'utilisateur peut la démarrer, la reprendre ou la fermer. L'écran peut proposer d'utiliser une conversation existante comme source de contexte, mais la sélection des tours et leur inclusion doivent rester explicites. Une session active ne peut pas être figée en dataset.

### 4. Jeux de données

La création d'un DatasetRevision depuis une session fermée doit présenter les interactions disponibles et leurs métadonnées source. L'utilisateur sélectionne les éléments à inclure. Les payloads d'origine sont conservés ; aucune trace ni sortie n'est réinterprétée comme score sans schéma d'évaluation déclaré.

### 5. Variantes et protocole

Le constructeur de protocole sélectionne :
- une révision d'expérience ;
- une ou plusieurs révisions de configuration concurrentes ;
- une révision de dataset figée ;
- des conditions et métadonnées de protocole.

Le même DatasetRevision est utilisé pour toutes les configurations comparées. Le protocole est immuable après création de sa révision ; une modification crée une révision sœur ou enfant explicite.

### 6. Exécutions

La première intégration UI peut planifier un lot de Runs et afficher leurs liaisons exactes. L'exécution réelle par fournisseur doit ensuite passer par un adaptateur générique du moteur d'inférence. Aucun écran ne doit simuler une exécution terminée ni enregistrer un résultat fictif.

## Frontières de modules

- `app.js` : navigation et injection du contexte projet.
- `ui/projects-workspace.js` (à créer) : sélection et création de projets ; aucun invariant expérimental.
- `ui/experiments-workspace.js` : sélection de projet, liste/création d'expériences et sessions de travail ; il appelle uniquement les services formels.
- `experiments/formal-store.js` : persistance atomique par produit/projet.
- `experiments/formal-model.js` : transitions et invariants purs.
- `experiments/legacy-migration-preview.js` et `legacy-migration-plan.js` : import historique explicite, jamais exécuté au démarrage.
- Adaptateur produit : déclarations de méthode et ressources spécifiques, sans dépendance inverse du moteur générique vers ICARE.

L'UI ne doit pas construire elle-même des objets internes ni dupliquer les règles de validation. Elle appelle des services qui chargent l'état, préparent les commandes, puis les transmettent au store.

## Stratégie de livraison

1. [x] Ajouter le contexte projet explicite et les tests de sélection/création sans toucher aux données existantes.
2. [x] Ajouter l'écran initial d'expériences : liste/création et sessions de travail.
3. [ ] Ajouter le parcours de fermeture de session et de création de DatasetRevision avec sélection des interactions source.
4. [ ] Ajouter le constructeur de protocole pour comparer plusieurs configurations sur le même dataset.
5. [ ] Ajouter le planning et l'affichage des Runs, puis seulement l'adaptateur d'exécution par fournisseur.
6. [ ] Ajouter une action de migration dans l'interface projet, avec prévisualisation, décisions et confirmation ; aucune migration au chargement.

Chaque étape doit conserver la coexistence avec le moteur historique. Le retrait de celui-ci est différé jusqu'à ce que tous ses consommateurs soient identifiés, migrés et testés.

## Critères d'acceptation UI

- Une expérience ne peut être ouverte que dans un projet explicite.
- Deux produits ne voient jamais les expériences l'un de l'autre.
- Une WorkSession active reste modifiable et n'est pas figée en dataset.
- Les interactions d'un dataset ont des références vers leur source historique.
- Deux configurations concurrentes peuvent être planifiées sur le même DatasetRevision.
- Les Runs affichent les révisions exactes du protocole, de la configuration et du dataset.
- Le rechargement de page restitue l'état formel depuis le store dédié.
- Les parcours de chat et de documents existants restent fonctionnels et leurs données ne sont pas modifiées.
