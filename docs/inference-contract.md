# Contrat d'inférence générique

Statut : contrats de tâches, routage, registre et premiers adaptateurs implémentés (OpenAI-compatible, Anthropic, Lemonade/SystemOne et scoring HTTP générique).

## Tâches

pAIllasse définit trois tâches stables :

- `llm` : génération et conversation avec un modèle de langage ;
- `transcription` : conversion audio vers texte ;
- `scoring` : évaluation d'un contenu selon un ensemble de critères fourni par le produit.

Les anciens noms `text` et `audio` sont acceptés comme alias de compatibilité et normalisés respectivement vers `llm` et `transcription`. Le nouveau code ne doit plus créer de nouvelles configurations avec ces alias.

## Profil de fournisseur

Un profil décrit une capacité disponible :

```json
{
  "id": "local-llm",
  "task": "llm",
  "provider": "openai-compatible",
  "baseUrl": "http://127.0.0.1:11434/v1",
  "model": "model-id",
  "credentialRef": "local-llm-key"
}
```

Le profil ne contient jamais la clé, le jeton ou le mot de passe. `credentialRef` désigne une entrée du coffre local. Les endpoints distants utilisent HTTPS ; HTTP est limité à la boucle locale. Les URL contenant des identifiants sont refusées.

Un fournisseur peut annoncer plusieurs tâches, mais chaque profil sélectionne une tâche précise. Les fournisseurs déclarent explicitement les tâches prises en charge.

## Routage

La configuration de routage est indépendante du descripteur produit et peut être modifiée par l'utilisateur dans son espace de configuration.

Une tâche peut utiliser :

- un profil direct, identifié par `profileId` ;
- une Gateway, identifiée par `gatewayId`, dont la liste de capacités doit inclure la tâche.

Le résolveur refuse un profil absent, une Gateway absente ou une capacité non déclarée. Les routes de Gateway utilisent les credentials de session configurés par le produit ; les profils directs ne transmettent pas automatiquement les credentials du navigateur.

La normalisation comprend une conversion de l'ancienne route `audio` vers `transcription`.

## Registre de fournisseurs

Un fournisseur enregistré expose :

- un identifiant stable ;
- une liste de tâches prises en charge ;
- une fonction `execute` ;
- éventuellement une fonction `discoverModels`.

Le registre refuse les identifiants en doublon et les appels vers une tâche non prise en charge. La découverte de modèles est facultative et explicite : le socle ne suppose pas que tous les fournisseurs exposent un catalogue.

## Contrat de scoring

Le socle reçoit une liste de critères fournie par le produit :

```json
[
  { "id": "quality", "label": "Qualité", "instructions": "Évaluer la qualité." },
  { "id": "coherence", "label": "Cohérence", "instructions": "Évaluer la cohérence." }
]
```

Le nombre de critères est libre. Les identifiants sont stables et uniques. Le socle ne réserve aucun identifiant, n'impose aucun nombre de dimensions et ne connaît pas les critères métier déclarés par le produit.

Chaque critère peut déclarer un type de valeur (`number`, `boolean` ou `category`). Un critère numérique peut déclarer ses propres bornes (`scale.min`, `scale.max`) ; sans bornes, toute valeur numérique finie est acceptée. Un critère catégoriel déclare ses valeurs autorisées. Les valeurs manquantes ou incompatibles avec le type et l'échelle sont rejetées. Le socle ne calcule pas la signification métier du score.

Chaque produit fournit ses critères et leurs consignes dans son descripteur. Un autre laboratoire pourra fournir un ensemble entièrement différent.

## Frontière avec les adaptateurs

Les adaptateurs OpenAI-compatible, Anthropic, Lemonade/SystemOne et scoring HTTP générique sont enregistrés séparément et testés contre ces interfaces. Lemonade reste limité à la boucle locale ; les autres endpoints distants exigent HTTPS.

Les anciennes routes et payloads spécifiques restent dans l'adaptateur du produit source tant que leur conversion vers le contrat générique n'a pas été validée. Aucune migration ne doit envoyer les critères métier déclarés par le produit à un fournisseur générique par défaut.
