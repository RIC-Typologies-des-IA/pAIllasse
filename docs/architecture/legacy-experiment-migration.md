# Migration du moteur historique d'expérimentation

Statut : inventaire, dry-run, interface de décisions et commit explicite implémentés ; aucun import automatique au démarrage et aucune migration réelle des données utilisateur encore exécutée.

## Pourquoi un adaptateur est nécessaire

Le moteur historique `browser/src/experiments/engine.js` mélange plusieurs concepts dans un même agrégat :
- branches de conversations ;
- snapshots de configuration ;
- exécutions conversationnelles ;
- traces, scoring et paramètres effectifs ;
- snapshots de workspace et de projet.

Le nouveau modèle sépare ces responsabilités. Une conversion mécanique des noms de champs créerait de fausses équivalences et pourrait transformer une branche de conversation en expérience scientifique ou un tour de conversation en Run expérimental sans protocole.

## Correspondances possibles, jamais automatiques

| Donnée historique | Candidat dans le modèle formel | Règle |
|---|---|---|
| `branch` | `WorkSession` | Candidat principal : une branche est un contexte de travail conversationnel, pas une Experience |
| `configurationSnapshot` | `ConfigurationRevision` | Seulement si l'expérience cible, le produit et le contexte méthodologique sont identifiés ; sinon conserver comme snapshot hérité |
| `contextTurnIds`, `contextTurns` | éléments d'un `DatasetRevision` | Préserver l'ordre, les identifiants source et les contenus exacts |
| `run` historique | élément de dataset (interaction) | Ce n'est pas un nouveau `Run` formel sans protocole, révision de dataset et conditions explicites |
| `trace`, `workflowTrace`, `scores`, `scoring` | métadonnées/artefacts de l'interaction | Préserver les données brutes ; ne pas les réinterpréter comme évaluation formelle sans schéma explicite |
| `workspaceSnapshot`, `projectSnapshot` | références d'artefacts / contexte | Conserver les snapshots et leurs identifiants/empreintes |
| `parentBranchId`, `sourceTurnId` | relations de filiation de session | Préserver les relations sans les assimiler à des dérivations scientifiques |
| `activeBranchId` | session active | Une session active ne doit pas être fermée implicitement pendant l'import |

## Décisions de migration obligatoires

Avant de générer les commandes d'import, un plan doit identifier :
1. le `productId` et le `projectId` propriétaires ;
2. l'`experienceId` cible (une branche ne crée pas implicitement une expérience) ;
3. les branches qui restent actives et celles que l'utilisateur accepte de fermer ;
4. les snapshots qui correspondent à des révisions de configuration identifiables ;
5. les ressources externes absentes ou non résolues ;
6. les données qui peuvent être figées en dataset sans perdre leur contexte ;
7. les secrets ou références de credentials à exclure des snapshots ;
8. les champs historiques inconnus à conserver dans une enveloppe d'origine.

Si une décision manque, l'élément reste dans la zone héritée et le rapport marque la correspondance comme non résolue. Le migrateur ne fabrique ni expérience, ni protocole, ni version de référentiel.

## Ordre de migration

1. **Inventaire en lecture seule** : compter branches, runs, tours, snapshots, traces, références et liens.
2. **Rapport de correspondance** : produire pour chaque élément un statut `exact`, `candidat`, `ambigu` ou `non_mappable`, avec raisons.
3. **Plan explicite** : générer les commandes formelles uniquement pour les correspondances approuvées.
4. **Prévalidation** : appliquer les commandes en mémoire, vérifier tous les invariants et calculer un rapport d'écarts.
5. **Écriture atomique** : persister le nouvel agrégat dans sa clé dédiée ; ne pas modifier la clé historique.
6. **Vérification** : comparer les nombres, identifiants, relations et empreintes des éléments migrés.
7. **Coexistence** : laisser le moteur historique disponible tant que tous les consommateurs n'ont pas basculé.
8. **Retrait différé** : supprimer l'ancien chemin seulement après preuve de restauration et vérification de non-régression.

## Idempotence et non-destruction

- Les identifiants formels issus d'un import sont déterministes à partir de `productId`, `projectId`, du type et de l'identifiant historique.
- Une clé d'idempotence identifie chaque lot d'import et sa source.
- Réexécuter le même lot ne crée pas de doublons.
- Une source déjà importée avec une empreinte différente déclenche un conflit explicite ; elle n'est pas écrasée.
- Les suppressions historiques de branches/runs ne sont pas reproduites comme suppressions physiques du registre formel. Elles doivent être représentées comme archivage/masquage ou conservées dans l'enveloppe historique.
- L'import ne supprime, ne réécrit et ne renomme jamais les clés IndexedDB historiques.

## Contrôle de migration

Le rapport doit contenir au minimum :
- empreinte de l'agrégat source ;
- nombre de branches, runs, interactions et snapshots ;
- nombre d'éléments importés, non résolus et ignorés ;
- correspondances d'identifiants source/cible ;
- versions de schéma du modèle formel et de l'adaptateur ;
- résultat de la validation des invariants ;
- empreinte du nouvel agrégat et date d'import.

Une migration est considérée valide seulement si le rapport explique chaque élément source, y compris ceux qui n'ont pas été importés.

## Conséquence

Le modèle formel devient l'autorité pour les nouvelles expériences. Le moteur historique reste un adaptateur de sessions conversationnelles jusqu'à la migration explicite de ses consommateurs. Cette coexistence est temporaire, mais préférable à une fusion prématurée des concepts ou à une perte de données.

## Première tranche implémentée : prévisualisation en lecture seule

Le module `browser/src/experiments/legacy-migration-preview.js` fournit désormais `inspectLegacyExperimentState`. Il :
- inventorie les branches et exécutions historiques sans modifier l'agrégat ;
- propose une branche comme candidate `WorkSession`, jamais comme `Experience` ;
- classe une exécution historique comme candidate d'élément de dataset, jamais comme `Run` formel ;
- exige explicitement l'expérience cible, l'identité de session, son statut actif/clos, le dataset et le schéma des éléments ;
- signale les branches parentes absentes, les index incohérents, les références de tours manquantes, les exécutions orphelines, les doublons et les cycles ;
- détecte les noms de champs sensibles dans les snapshots/traces sans recopier les valeurs dans le rapport.

Cette première tranche ne génère volontairement aucune commande formelle et ne permet aucune écriture. Elle établit un inventaire vérifiable avant de construire le plan d'import approuvé. Les décisions métier et les règles de conservation restent à la charge de l'étape suivante.

## Deuxième tranche : plan d'import approuvé et dry-run

Le module `browser/src/experiments/legacy-migration-plan.js` expose `buildLegacyMigrationPlan`. Il construit une liste de commandes formelles et les exécute en mémoire sur une copie de l'état cible pour vérifier les invariants avant toute persistance.

L'appelant doit fournir explicitement :
- le produit, le projet et une `Experience` cible déjà existante ;
- une décision pour chaque branche : identifiant de `WorkSession` et statut `active` ou `closed` ;
- une décision pour chaque exécution historique : inclusion ou exclusion motivée ;
- pour chaque branche fermée qui importe des interactions, les identifiants du `Dataset` et de sa révision.

Les interactions incluses sont conservées comme payloads historiques exacts dans les éléments du dataset, avec les identifiants de provenance. Une session active ne peut pas être figée en dataset. Une branche active reste active ; aucune fermeture implicite n'est effectuée. Les exécutions exclues exigent une raison. Les snapshots de configuration et de workspace ne sont pas convertis en configuration formelle par supposition : ils restent dans la source historique.

Le plan est lié à une empreinte de source et à un lot déterministe par produit/projet/source. Chaque commande porte une clé d'idempotence. Le dry-run renvoie l'état formel candidat validé, les correspondances et les comptes, mais indique explicitement `persisted: false` et `sourceModified: false`. Il n'existe toujours aucune écriture IndexedDB ni aucune suppression de données historiques dans ce module.

La couverture automatisée vérifie notamment les décisions obligatoires, l'existence de l'Experience cible, le refus de fermer implicitement une session active, la conservation exacte du payload, le refus des données sensibles détectées et la validation du résultat par le modèle formel.

## Troisième tranche : validation transactionnelle du commit

`dispatchLegacyMigrationPlan` dans `formal-store.js` est le seul chemin de commit actuellement fourni. Il :
- vérifie que le plan vise exactement le produit et le projet du stockage ;
- vérifie l'empreinte de l'état formel de base afin de refuser un plan devenu obsolète ;
- rejoue toutes les commandes dans une seule transaction IndexedDB sur la clé formelle dédiée ;
- vérifie à nouveau les invariants, la portée produit et l'empreinte du résultat avant commit ;
- rend la répétition du même lot idempotente et refuse les lots partiellement présents ou les clés réutilisées avec une commande différente.

Ce chemin ne modifie jamais la clé historique. Le panneau Expérimentations fournit désormais le consommateur applicatif explicite : il lit la clé historique du projet, inventorie aussi les identifiants de tours, affiche les blocages et avertissements, demande une Experience cible existante, une décision de statut par branche et une décision d'inclusion/exclusion motivée par exécution. Il construit ensuite le dry-run, affiche les comptes et exige une confirmation avant commit.

Avant le commit, le panneau relit la source historique et compare son JSON canonique exact, puis revérifie l'inventaire des identifiants de tours ; au moindre changement, il refuse le plan. Le service vérifie aussi exactement l'état formel de base. Le service de commit revalide en plus l'état formel de base et applique toutes les commandes dans une transaction atomique. Après import, l'interface relit l'état formel. Les clés et valeurs historiques restent inchangées.

Le smoke test Chromium exerce ce parcours avec une source historique synthétique : prévisualisation, décision explicite, dry-run, commit, vérification de la WorkSession et du Dataset formels, puis comparaison octet-logique de la valeur historique avant/après. Cela valide le chemin technique, mais ne constitue pas encore une migration réelle des données utilisateur ni une validation métier de chaque correspondance.
