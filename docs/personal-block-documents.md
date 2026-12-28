# Documents personnels à blocs

Cette tranche ajoute un espace de documents personnels au-dessus du modèle `paillasse/blocks`.

## Portée

Les documents créés ici sont personnels et privés, enregistrés dans la base IndexedDB pAIllasse et isolés par `productId` et identité locale. Ils ne sont pas ajoutés aux documents fournis par le produit et ne deviennent pas des documents de projet. Aucun partage implicite n'est possible.

La collaboration projet viendra avec les politiques de gouvernance et les grants signés. Une préférence d'interface ne constitue jamais une autorisation d'accès.

## Persistance

Le schéma IndexedDB passe de la version 3 à la version 4 par ajout du magasin `documents` et de ses index (`productId`, `projectId`, `scope`, `ownerId`, `updatedAt`). Les magasins existants (`projects`, `turns`, `settings`, `operations`, `conversations`, `messages`) et leurs enregistrements ne sont ni réécrits ni supprimés.

Les documents personnels portent `scope: personal`, `visibility: private` et `projectId: null`. Les données sont validées au chargement ; une structure invalide provoque une erreur et n'est jamais écrasée silencieusement.

L'enregistrement est optimiste et atomique : la révision persistée attendue est comparée dans la même transaction IndexedDB que l'écriture. Un onglet obsolète ne peut donc pas écraser la dernière version locale.

## Modèle de blocs

Le modèle `paillasse/blocks` prend en charge les paragraphes, titres, citations, blocs de code, éléments de liste, séparateurs et tableaux. Les identifiants des blocs sont stables ; les transactions d'insertion, mise à jour, déplacement et suppression sont vérifiées par révision.

Le parseur et le sérialiseur Markdown couvrent les structures prises en charge. Les ancres textuelles ciblent un bloc et une plage de texte, puis tentent une résolution par citation et contexte si le contenu a été déplacé.

## Interface

L'espace « Mes documents » est séparé du chat et des documents de produit. Il propose la création, l'édition de blocs, leur déplacement et leur suppression, l'enregistrement explicite avec contrôle de révision et l'export Markdown. L'envoi volontaire d'un passage sélectionné au chat copie le texte choisi dans le message utilisateur ; il ne crée ni lien vivant vers le document ni synchronisation implicite.

Les contenus restent textuels dans cette première interface. Les commentaires ciblés sont attachés à un bloc stable et à une plage de texte, avec citation et contexte pour retrouver un passage déplacé. Les fils acceptent des réponses et peuvent être résolus ou rouverts. L'interface signale les ancres ambiguës ou perdues sans les déplacer automatiquement. La mise en forme inline riche, l'insertion depuis le chat et la publication vers un projet ne sont pas encore activées.

## Limites

- L'export Markdown couvre les structures prises en charge, sans garantir la conservation d'extensions ou de mises en forme inconnues.
- Les documents personnels sont locaux à ce navigateur et à cette base produit.
- Les fils de commentaires sont enregistrés dans le même enregistrement IndexedDB que le document, avec une révision indépendante pour éviter qu'un onglet écrase les commentaires d'un autre. Chaque mutation vérifie atomiquement la révision du contenu et celle des commentaires ; une écriture concurrente obsolète est refusée et doit être rechargée.
- Les commentaires ciblés sont actuellement disponibles sur les blocs textuels ; les cellules de tableaux et les sélections traversant plusieurs blocs ne sont pas encore ciblées.
- Aucun mécanisme de synchronisation multi-appareil n'est activé pour ces documents.
- Les documents de projet partagés utiliseront les grants et l'adaptateur Yjs, avec une politique explicite ; ils ne sont pas créés par cette interface.
