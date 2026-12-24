# Configuration des moteurs d'inférence

Statut : modèle de configuration et résolution des routes v1 implémentés ; interface de configuration et découverte interactive à venir.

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
- protocole du fournisseur (`openai-compatible` ou `anthropic`) ;
- secret récupéré séparément dans le coffre, le cas échéant ;
- mode d'authentification adapté au fournisseur direct ou à la Gateway.

Le protocole peut être déclaré explicitement. Cela permet notamment de passer par un proxy compatible Anthropic sans dépendre du nom d'hôte `api.anthropic.com`.

## 4. Scoring générique

Le moteur `scoreTextWithModel` construit ses consignes à partir d'un profil fourni par le produit. Chaque dimension déclare :
- un identifiant stable ;
- un libellé ;
- des consignes d'évaluation ;
- une borne minimale et une borne maximale.

Le moteur vérifie que la réponse du modèle est un objet JSON valide contenant exactement les dimensions demandées et des scores numériques dans les bornes. Il ne contient aucune dimension I-C-A-R-E : le produit Assistant-ICARE déclarera son propre profil à cinq dimensions.

## 5. À venir

- Interface pour ajouter et configurer les fournisseurs et Gateways.
- Découverte interactive des modèles, avec sélection distincte par tâche.
- Gestion des credentials depuis l'interface, sans les exposer dans les exports de configuration.
- Tests navigateur des appels directs, des Gateways et des moteurs locaux.
