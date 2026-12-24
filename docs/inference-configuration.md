# Configuration des moteurs d'inférence

Statut : modèle de configuration, résolution des routes et interface de configuration v1 implémentés. La CI couvre la découverte des modèles sur un endpoint simulé et la persistance chiffrée des credentials.

## 1. Principe

Le produit déclare les tâches qu'il utilise dans `product.json` :

- `llm` pour la génération ;
- `transcription` pour la reconnaissance audio ;
- `scoring` pour l'évaluation structurée ;
- les autres types déclarés par le contrat produit.

La configuration locale choisit un fournisseur ou une Gateway indépendamment pour chaque tâche. Un même fournisseur peut servir plusieurs tâches, avec un modèle différent pour chacune.

## 2. Configuration locale

Exemple de configuration stockée dans IndexedDB :

```json
{
  "schemaVersion": 1,
  "providers": [
    {
      "id": "local-models",
      "name": "Moteurs locaux",
      "protocol": "openai-compatible",
      "baseUrl": "http://127.0.0.1:1234/v1",
      "enabledTasks": ["conversation", "evaluation"],
      "models": {
        "conversation": "assistant-model",
        "evaluation": "judge-model"
      },
      "credentialId": "local-models"
    }
  ],
  "gateways": [
    {
      "id": "shared-gateway",
      "name": "Gateway mutualisée",
      "url": "https://gateway.example.test",
      "enabledTasks": ["transcription"],
      "models": { "transcription": "speech-model" }
    }
  ],
  "routes": {
    "conversation": { "kind": "provider", "providerId": "local-models" },
    "evaluation": { "kind": "provider", "providerId": "local-models" },
    "transcription": { "kind": "gateway", "gatewayId": "shared-gateway" }
  }
}
```

Les identifiants de credentials pointent vers le coffre local. Les clés API ne sont jamais stockées dans cette configuration : elles sont enregistrées séparément via le coffre AES-GCM. Les routes Gateway utilisent les credentials de session du navigateur (`credentials: include`) et ne reçoivent pas de clé API locale.

Les fournisseurs distants doivent utiliser HTTPS. HTTP est accepté uniquement sur la boucle locale pour les moteurs de développement. Les URLs ne peuvent contenir ni identifiants, ni paramètres, ni fragments.

## 3. Résolution d'une tâche

`resolveConfiguredInferenceTask` valide l'ensemble de la configuration puis retourne les paramètres nécessaires à l'adaptateur d'inférence :
- URL et modèle sélectionné pour cette tâche ;
- protocole du fournisseur (`openai-compatible`, `anthropic` ou `lemonade-systemone`) ;
- secret récupéré séparément dans le coffre, le cas échéant ;
- mode d'authentification adapté au fournisseur direct ou à la Gateway.

Le protocole peut être déclaré explicitement. Cela permet notamment de passer par un proxy compatible Anthropic sans dépendre du nom d'hôte `api.anthropic.com`. Le protocole `lemonade-systemone` est un adaptateur générique de scoring local : il transforme les dimensions du profil en questions `noul` et convertit les réponses `answers.<dimension>.noul` en scores. Il est limité à HTTP sur localhost/loopback et découvre les modèles FastFlowLM marqués `classification` et `systemone`.

## 4. Scoring générique

Le moteur `scoreTextWithModel` construit ses consignes à partir d'un profil fourni par le produit. Chaque dimension déclare :
- un identifiant stable ;
- un libellé ;
- des consignes d'évaluation ;
- une borne minimale et une borne maximale.

Le moteur vérifie que la réponse du modèle est un objet JSON valide contenant exactement les dimensions demandées et des scores numériques dans les bornes. L'adaptateur Lemonade SystemOne applique la même validation, avec une plage 0–1. Aucun code de scoring ne contient les dimensions I-C-A-R-E : le produit Assistant-ICARE déclarera son propre profil à cinq dimensions.

## 5. Limites actuelles

- La découverte utilise `/models` compatible OpenAI ou Anthropic et un filtre dédié pour Lemonade SystemOne ; les variantes spécifiques à d'autres moteurs locaux (par exemple les catalogues audio spécialisés) restent à ajouter.
- Les fournisseurs déjà créés ne disposent pas encore d'un écran complet d'édition de leur URL et de leur protocole ; on peut modifier les modèles, remplacer la clé et supprimer/recréer le fournisseur.
- Le smoke test navigateur utilise un endpoint local simulé. Les tests de compatibilité avec des fournisseurs réels et des Gateways déployées restent à effectuer.
- L'exécution des tâches depuis un espace de travail et l'interface de lancement du scoring seront intégrées avec les vues d'expérimentation.
