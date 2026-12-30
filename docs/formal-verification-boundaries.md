# Frontières de vérification formelle entre pAIllasse et les produits

Statut : cible d'architecture. Aucun modèle Lean n'est déplacé ou exécuté dans le navigateur par cette décision.

## Principe

Le dépôt qui possède le contrat métier ou technique possède aussi son modèle formel de référence et les preuves qui portent sur ce contrat.

La frontière ne dépend pas du langage (Lean, TLA+, TypeScript) ni de l'outil de preuve. Elle dépend de la responsabilité modélisée.

## Ce qui appartient à pAIllasse

pAIllasse possède les modèles et invariants génériques du runtime :

- typage des nœuds de workflow, compatibilité entrée/sortie, graphe et routage ;
- sémantique générique d'exécution, transitions, erreurs et limites ;
- filiation générique des branches, exécutions, snapshots et provenance ;
- contrats d'enveloppes de persistance et isolation par `productId` ;
- protocoles d'invitation, révocation, synchronisation, présence et transport collaboratif ;
- invariants techniques de sécurité, idempotence et reprise.

Ces modèles doivent être formulés sans vocabulaire métier d'un produit et reliés aux contrats JavaScript réellement exécutés par le runtime pAIllasse. La CI doit vérifier leur cohérence avec ces contrats, sans imposer Lean ou WebAssembly au runtime navigateur.

## Ce qui appartient à un produit

Le produit possède les modèles qui expriment son domaine :

- méthode, ontologie et vocabulaire ;
- dimensions, critères et règles d'interprétation du scoring ;
- invariants des parcours et décisions métier ;
- rôles et autorisations propres au domaine ;
- formats historiques, schémas de données et règles de migration du produit.

Un modèle de l'ancien stockage du produit source (version 1, magasins `projects/turns/settings`) reste dans le dépôt source historique comme spécification de compatibilité tant que ces données doivent être reprises. Il ne devient pas le schéma générique de pAIllasse.

## Traitement des modèles existants

La modification du dépôt source historique qui introduit le noyau formel contient des éléments de deux catégories :

1. Le modèle de workflow, des types de nœuds, du routage, des expériences et de la filiation des branches est générique. Il a vocation à être porté vers pAIllasse après comparaison avec le moteur réellement livré dans `browser/src/workflows` et `browser/src/experiments`.
2. Le modèle de persistance historique décrit un format propre au produit. Il reste dans le dépôt source, auprès de son adaptateur de migration.

Tant que le portage n'est pas réalisé, le noyau Lean du dépôt source historique peut rester une spécification de compatibilité de l'ancien runtime. Il ne doit pas être présenté comme le futur moteur métier du socle générique.

## Règles de migration

- Ne pas copier un module Lean dans pAIllasse sans adapter son vocabulaire et ses invariants au contrat générique réellement livré.
- Ne pas remplacer un modèle TLA+ existant par Lean sans démontrer que les propriétés couvertes sont équivalentes.
- Ne pas modifier les formats sérialisés pour simplifier la preuve.
- Conserver les tests aller-retour et les fixtures historiques.
- Lean est un outil de conception et de vérification en CI. Sa compilation WASM, son exécution dans un Worker et l'ajout d'un runtime formel dans la PWA sont des décisions distinctes, à prendre seulement après mesure et validation navigateur.
- Les dépendances de vérification (Lean/Lake/elan) ne doivent pas imposer NixOS, un serveur applicatif ou un runtime natif aux utilisateurs de la PWA.

## Critères d'acceptation d'un portage vers pAIllasse

1. Le contrat formel n'emploie aucun type, identifiant ou règle propre à un produit.
2. Chaque invariant est relié à un comportement du runtime générique.
3. Les preuves sont exécutées en CI et les contrats générés sont comparés aux interfaces consommées par JavaScript.
4. Les tests de compatibilité garantissent que les données existantes restent lisibles et inchangées.
5. Le modèle ne devient pas une dépendance d'exécution navigateur tant que le runtime effectif reste JavaScript.
