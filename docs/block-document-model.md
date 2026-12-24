# Modèle documentaire à blocs — prototype

Ce prototype définit un contrat de données indépendant de l'interface, du stockage et du transport collaboratif. Il ne remplace pas les documents fournis par les produits ni leurs variantes locales.

## Format

Un document utilise le schéma versionné `paillasse/blocks` et contient des blocs identifiés de manière stable. Les types initiaux sont paragraphe, titre, citation, code, élément de liste, séparateur et tableau. Les tableaux sont rectangulaires et leurs cellules sont textuelles dans cette première tranche.

Le modèle est volontairement plus petit que le moteur Offidia. Il ne reprend ni `offidia/notes`, ni HTML arbitraire, ni la persistance ou la synchronisation d'Offidia.

## Modifications

Les modifications passent par des transactions contenant une révision attendue et une séquence de commandes `insert`, `update`, `move` ou `delete`. Une transaction est appliquée sur une copie : si une commande échoue, le document source reste inchangé. L'identifiant et le type d'un bloc sont immuables après création.

La révision est un garde-fou local contre les écritures basées sur un état périmé ; elle ne prétend pas résoudre les conflits multi-utilisateurs. Cette responsabilité appartiendra à l'adaptateur Yjs.

## Commentaires

Une ancre contient l'identifiant du bloc et une citation avec offsets UTF-16, préfixe et suffixe. Si le texte se déplace dans le même bloc, l'ancre peut être résolue à nouveau. Si le bloc disparaît, l'ancre devient orpheline ; elle n'est pas silencieusement rattachée à un autre bloc.

## Markdown

Le parseur et le sérialiseur couvrent les structures de base, dont les tableaux. Le round-trip préserve la structure prise en charge, mais pas les mises en forme inline arbitraires, les extensions Markdown ni les métadonnées inconnues. Ce prototype ne doit donc pas être utilisé comme convertisseur sans perte pour des documents existants.

## Suite

1. Vérifier ce contrat dans la CI.
2. Ajouter un adaptateur Yjs avec identités de blocs stables, sans changer le document Yjs historique `content`.
3. Construire une interface d'édition de blocs et de tableaux.
4. Relier les commentaires à des ancres bloc/texte et définir explicitement leur comportement lors des suppressions.
5. Tester deux clients concurrents, le chargement hors ligne et le round-trip avant toute migration de stockage.
