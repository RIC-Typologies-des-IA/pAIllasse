# Scoring des sorties expérimentales

Le moteur de scoring transforme les critères déclarés par un produit en une évaluation structurée. Il reste indépendant des référentiels métier et réutilise le registre générique des fournisseurs d'inférence.

## Contrat produit

Le profil de scoring reprend `mode` (`single-label` ou `multilabel`) et `criteria`. Chaque critère possède un identifiant stable, un libellé et des instructions. Les valeurs sont typées :

- `number` : nombre fini, avec une échelle facultative `scale.min/max` ;
- `boolean` : vrai/faux ;
- `category` : valeur exacte parmi `allowedValues`.

Les critères sont validés par les contrats d'inférence partagés avant tout appel réseau.

## Deux voies d'exécution

1. Un profil d'inférence `task: llm` construit un message système d'évaluation, appelle le fournisseur (OpenAI-compatible, Anthropic, Lemonade, etc.) via le registre, puis parse un objet JSON strict.
2. Un profil `task: scoring` délègue à un fournisseur spécialisé, notamment `http-scoring`, avec le texte, le mode et les critères validés.

Dans les deux cas, les clés attendues doivent correspondre exactement aux identifiants des critères et les valeurs sont normalisées par `normalizeScoringResult`. Les réponses incomplètes, supplémentaires ou hors plage sont rejetées.

## Enregistrement expérimental

`scoreExperimentOutput()` renvoie `scores` et les métadonnées de provenance. Le résultat peut être passé à `recordExperimentRun()` sous les champs `scores` et `scoring`. Les comparaisons existantes continuent de comparer les valeurs numériques et catégorielles ; les métadonnées du profil et du fournisseur restent attachées à l'exécution.

## Limites

- Le moteur est une API pour les runners d'expériences ; cette tranche n'ajoute pas encore de panneau de configuration ou de bouton de scoring dans l'interface.
- Le mode est transmis au moteur LLM ou au fournisseur spécialisé ; la validation des valeurs reste stricte, mais les règles métier de décision doivent être précisées par le produit.
- Aucun score n'est calculé automatiquement sans profil d'inférence et profil de scoring explicites.
