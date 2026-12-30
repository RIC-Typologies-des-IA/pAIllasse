# Données existantes et stratégie de migration

Statut : stratégie de référence. L'inventaire décrit ci-dessous doit être confronté aux données réellement présentes dans les navigateurs et aux adaptateurs effectivement livrés avant toute migration en production.

## Objectif

Construire un stockage propre pour pAIllasse sans perdre la possibilité de reprendre des données issues d'une ancienne application produit.

La priorité est la qualité du nouveau modèle. La compatibilité avec les données existantes est recherchée lorsqu'elle reste simple, vérifiable et non destructive. Elle ne doit pas imposer au socle une architecture incohérente.

## Structure historique à prendre en compte

L'ancien client navigateur utilisait une base IndexedDB de version 1 avec les magasins suivants :

- `projects` : projets, clé primaire `id` ;
- `turns` : conversations, clé primaire `id`, index `projectId` ;
- `settings` : espaces de travail et paramètres, clé primaire `id`.

Les espaces de travail, expériences, profils, prompts personnalisés, commentaires, annotations, traces et paramètres d'inférence pouvaient être enregistrés dans `settings`, sous des clés ou préfixes distincts. Les paramètres de navigation et le thème pouvaient également être conservés dans `localStorage`.

Les pièces jointes peuvent contenir le fichier original encodé en base64 ainsi que du texte extrait. Une migration doit éviter les copies intermédiaires non bornées et vérifier les tailles avant écriture.

## Exports historiques

Les anciens exports pouvaient contenir un projet, ses conversations, son espace de travail et ses données expérimentales. Les imports doivent créer des identifiants locaux non conflictuels, conserver les identifiants sources dans les métadonnées et remapper les références internes connues.

Les secrets et clés API ne doivent jamais être inclus dans un export. Le coffre chiffré local et sa clé non exportable relèvent d'un parcours de migration distinct, avec vérification de la capacité réelle de déchiffrement.

Les formats historiques doivent être identifiés par version et validés explicitement. Ne pas supposer qu'un export global est complet tant que son parcours de création n'a pas été vérifié.

## Contraintes d'origine navigateur

IndexedDB et `localStorage` sont isolés par origine web (schéma, hôte et port), et non par chemin. Deux applications publiées sous des chemins différents d'un même hôte peuvent donc partager ces stockages. Cette possibilité dépend du maintien de la même origine et ne doit pas être confondue avec le périmètre d'un Service Worker ou de son cache.

Une publication sur un autre domaine exige un import explicite. Aucun accès à une base d'une autre origine ne doit être présumé.

## Stratégie de migration

### 1. Lecture seule et inventaire

Lire la base historique sans la modifier. Relever les magasins, volumes, clés, versions de documents, références croisées et présence des pièces jointes. Ne jamais supposer qu'un profil ou un projet est vide.

### 2. Stockage cible

Le contrat de stockage pAIllasse isole les données par produit. Les objets métier restent opaques dans leur enveloppe ; le socle n'interprète ni les critères spécialisés ni les objets propres à l'ontologie d'un produit.

### 3. Adaptateur de reprise

Un adaptateur propre au format source lit les données historiques et les convertit vers les enveloppes pAIllasse sans écrire dans la base source. La migration doit être idempotente magasin par magasin. Le marqueur de reprise est écrit dans la même transaction que les données copiées afin qu'une migration interrompue puisse reprendre sans dupliquer les enregistrements.

L'existence, le chemin et le statut de livraison de chaque adaptateur doivent être vérifiés dans le code avant d'être annoncés comme implémentés.

### 4. Vérification

Comparer avant et après migration :

- nombre et identifiants des projets ;
- nombre de conversations par projet ;
- nombre de branches et d'exécutions ;
- nombre de profils, documents, commentaires et annotations ;
- nombre et taille des pièces jointes ;
- paramètres de fournisseurs et de routage ;
- présence et capacité de déchiffrement du coffre local.

Les clés et secrets ne sont jamais affichés dans les rapports de validation.

### 5. Conservation

La base historique reste intacte après migration. Aucun code ne la supprime automatiquement. Sa suppression éventuelle est une décision séparée, après sauvegarde et validation de la reprise.

### 6. Import inter-origines

Conserver un adaptateur d'import pour les exports historiques explicitement supportés. L'importeur accepte uniquement les versions documentées, vérifie les références et signale les champs inconnus ou non repris. Il ne remplace pas un projet existant sans action explicite.

## Invariants

- La source historique est en lecture seule.
- Une migration répétée ne crée pas de doublons.
- Une migration interrompue peut reprendre.
- Les identifiants et relations sont préservés ou remappés de manière traçable.
- Les pièces jointes restent intégrales.
- Les secrets ne sont ni exportés ni exposés.
- Aucune migration n'efface la source.
- Un rapport de vérification est produit avant que la nouvelle application devienne le chemin principal.

## Points à vérifier avant production

- Les valeurs exactes de tous les champs et versions d'objets dans les données réelles des navigateurs.
- La migration d'une CryptoKey non exportable dans tous les navigateurs cibles.
- Le comportement du stockage local sur les profils de navigateur et installations PWA existants.
- La couverture réelle des formats d'export historiques.
- Les données d'un éventuel runtime serveur, qui ne sont pas dans la base IndexedDB du client navigateur et suivent une stratégie séparée.
