# Documents personnels à blocs

Cette tranche ajoute un espace de documents personnels au-dessus du modèle `paillasse/blocks`.

## Portée

Les documents créés ici sont personnels et privés, enregistrés dans la base IndexedDB namespacée du produit courant. Ils ne sont pas ajoutés aux documents fournis par le produit et ne deviennent pas des documents de projet. Aucun partage implicite n'est possible.

La collaboration projet viendra avec les politiques de gouvernance et les grants signés. Le présent dépôt ne transforme pas une préférence d'interface en autorisation d'accès.

## Persistance

Le schéma IndexedDB passe de la version 2 à la version 3 par ajout du magasin `documents` et de ses index (`scope`, `projectId`, `ownerId`, `updatedAt`). Les magasins existants et leurs enregistrements ne sont ni réécrits ni supprimés.

Les documents personnels enregistrés portent `scope: personal`, `visibility: private` et `projectId: null`. Les données sont validées au chargement ; une structure invalide provoque une erreur et n'est jamais écrasée silencieusement.

L'enregistrement est optimiste et atomique : la révision persistée attendue est comparée dans la même transaction IndexedDB que l'écriture. Un onglet obsolète ne peut donc pas écraser la dernière version locale.

## Interface

L'espace « Mes documents » est séparé de l'éditeur de variantes des documents du produit. Il propose des blocs paragraphes, titres, listes, citations, code, séparateurs et tableaux, le déplacement et la suppression de blocs, ainsi qu'un export Markdown.

Les contenus restent textuels dans cette première interface. La mise en forme inline riche, les commentaires ciblés, l'insertion depuis le chat et la publication vers un projet ne sont pas encore activés.

## Limites

- L'export Markdown couvre les structures prises en charge par le modèle, sans garantir la conservation d'extensions ou de mises en forme inconnues.
- Les documents personnels sont locaux à ce navigateur et à cette base produit.
- Aucun mécanisme de synchronisation multi-appareil n'est activé pour ces documents.
- Les documents de projet partagés utiliseront les grants et l'adaptateur Yjs, avec une politique explicite ; ils ne sont pas créés par cette interface.
