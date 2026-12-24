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


## Adaptateur Yjs (prototype)

L'adaptateur `src/documents/yjs-block-document.js` stocke les blocs sous des clés Yjs namespacées propres au document à blocs. Il n'utilise pas le champ texte historique `content`, ni le `metadata` déjà employé par les documents partagés existants.

Le seed est une opération distincte, à exécuter par le créateur avant d'ouvrir la connexion aux pairs. Les autres clients ouvrent un document déjà initialisé ; ils ne tentent pas de le peupler à leur arrivée. Cela évite une initialisation concurrente non déterministe.

Les textes de blocs et les cellules de tableaux sont des `Y.Text`. Les identifiants de blocs restent des clés sémantiques stables. L'ordre est une séquence de références d'identifiants ; la projection élimine les doublons éventuels issus de déplacements concurrents. Le transport reste celui de pAIllasse.

Les transactions structurelles exigent le vecteur d'état lu avec le snapshot. Le lot complet est validé par le modèle pur avant mutation Yjs. Les modifications concurrentes du texte passent par `Y.Text` et convergent via Yjs. Ce prototype ne règle pas encore les politiques de résolution métier d'un déplacement concurrent ni les commentaires sur cellules de tableaux.
