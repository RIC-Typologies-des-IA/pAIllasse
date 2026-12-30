# Contrat d'espace de travail, de prompts et d'annotations

Statut : moteur de données générique implémenté. Le branchement de l'éditeur graphique et des écrans de laboratoire reste à faire.

## Espace de travail

Le module `browser/src/workspace/engine.js` gère :

- les profils de personnalisation indépendants ;
- les documents de travail et leurs brouillons ;
- les jalons et l'historique des versions ;
- la bibliothèque de prompts personnels et fournis par le produit ;
- les commentaires et leurs ancres ;
- les liens vers les traces ;
- les sessions contributives et les propositions versionnées ;
- les sauvegardes personnelles.

Les prompts fournis par le produit sont en lecture seule. Les prompts personnels peuvent être créés, modifiés, renommés et supprimés. Le moteur ne fournit aucun prompt métier par défaut : le descripteur du produit les apportera.

Les propriétés inconnues des anciens états sont conservées lors de la normalisation. Le moteur passe son enveloppe à la version 6 sans jeter silencieusement les champs métier historiques.

## Stockage

- Clé globale : `laboratory:workspace`
- Clé par projet : `laboratory:workspace:<projectId>`
- Portée réelle : `productId` et, si présent, `projectId`

`loadWorkspace` cherche d'abord l'espace projet puis utilise l'espace global comme valeur de départ. `saveWorkspace` écrit dans l'espace projet lorsqu'un identifiant de projet est fourni.

L'adaptateur de migration copie les anciennes clés du produit source vers ces enveloppes sans modifier la source. L'adaptateur `legacy-product-backup.js` permet de réimporter les fichiers historiques `ancien format de personnalisation` dans le format de sauvegarde générique.

## Commentaires et ancres

Les commentaires peuvent être généraux, liés à une plage de texte ou attachés à une section.

Le module `browser/src/documents/text-anchors.js` fournit :

- des ancres de plage de texte avec offsets UTF-16, citation et contexte ;
- la résolution d'une ancre après modification du document ;
- des ancres de section avec identifiant stable ;
- une résolution qui distingue `resolved`, `orphaned`, `ambiguous` et `unanchored`.

Le parseur Markdown reconnaît les titres ATX (`#` à `######`) et les identifiants explicites `{#section-id}`. Les blocs de code clôturés ne sont pas interprétés comme des titres. Un identifiant explicite reste stable même si le titre change.

Si une ancre ne peut plus être résolue de façon non ambiguë, le moteur le signale au lieu de déplacer arbitrairement le commentaire.

Le format PMD n'est pas encore un parseur intégré. Le modèle d'ancres est indépendant du format et pourra recevoir un adaptateur PMD sans modifier le stockage des commentaires.

## Contributions versionnées

Les sessions contributives figent les versions de référence et les brouillons au démarrage. Le moteur construit ensuite :

- un diff de référence reconstructible ;
- un diff de session explicatif ;
- une empreinte SHA-256 de la référence et du résultat final ;
- les commentaires et leurs descriptions d'ancres ;
- les modifications de prompts ;
- les liens vers les traces ajoutées pendant la session.

Les opérations de texte utilisent des plages atomiques exprimées en offsets UTF-16. Leur application vérifie d'abord le hachage de la version de départ et refuse les plages périmées ou chevauchantes.

La transmission reste explicite : créer une proposition ne l'envoie à aucun serveur ni dépôt externe.

## Frontière produit

Le socle ne contient aucun prompt métier, aucune consigne spécialisée, aucune ontologie ni aucun barème. Le produit fournit son catalogue documentaire, ses prompts, ses libellés, ses ressources et ses canaux de contribution.

Le module d'interface historique `laboratory.js` n'est pas déplacé en bloc : il mélange le moteur générique et les presets, chemins, textes et intégrations propres au produit source. Seul le cœur générique est extrait ici.
