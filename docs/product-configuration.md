# Contrat de configuration d'un produit

Statut : contrat v1 implémenté pour le manifeste, la validation des ressources et le chargement des prompts ; le montage complet des espaces fonctionnels sera ajouté progressivement.

## 1. Principe

Un produit est un paquet déclaratif livré avec une version identifiée du runtime pAIllasse. Le fichier racine est `product.json`. Les contenus métier (prompts, référentiels, ontologies, workflows) sont des ressources versionnées référencées par chemin relatif dans le paquet.

La configuration ne peut pas exécuter de JavaScript arbitraire. Elle sélectionne des capacités enregistrées dans le runtime et leur fournit des données validées. Une extension exécutable devra être un module explicitement enregistré et versionné, jamais un script téléchargé implicitement depuis un manifeste.

## 2. Forme du contrat v1

- `schemaVersion` : version du contrat de configuration.
- `product` : identifiant stable, nom, nom court, description et texte d'accroche.
- `presentation` : titre de l'espace et du laboratoire, libellés de navigation, principes d'accueil et palette de couleurs limitée à des jetons CSS autorisés. Le logo RIC et la mention « Laboratoire IA du RIC » restent fournis par le shell commun.
- `capabilities` : capacités activées parmi celles proposées par le runtime.
- `collaboration` : rôles, permissions, rôle par défaut et durée des invitations ; les rôles sont propres au produit, tandis que le moteur d'accès reste générique. La v1 impose une approbation explicite du propriétaire.
- `prompts` : bibliothèque de prompts fournis par le produit, chacun associé à une ressource versionnée.\n- `inference.tasks` : tâches déclarées (`llm`, `transcription`, `scoring`, `embedding`, `classification`) ; chaque tâche possède un identifiant stable et peut référencer un profil de scoring.
- `scoringProfiles` : profils métier indépendants du moteur, avec dimensions, libellés, consignes et bornes.
- `workflows` : identifiants de workflows et ressources correspondantes.
- `resources` : références relatives vers prompts, documents, ontologies, catalogues et autres contenus.
- `storage` : identifiant stable du produit et éventuelles sources historiques explicitement importables.
- `compatibility.runtime` : plage semver supportée par le runtime.

Le contrat est publié dans [`schemas/product.schema.json`](../schemas/product.schema.json) et vérifié par `validateProductConfig`. Le chargeur compare aussi la version réelle du runtime à la plage déclarée. La syntaxe v1 accepte des comparateurs semver simples combinés, par exemple `>=0.1.0 <1.0.0`.

Le logo RIC et la mention institutionnelle du Laboratoire IA sont des éléments du shell pAIllasse, pas des ressources substituables par le produit. Le produit peut définir son nom, son sous-titre, les libellés de navigation, les textes d'accueil et une palette contrôlée. La palette n'autorise ni CSS arbitraire ni chargement de code.

## 3. Exemple conceptuel Assistant ICARE

Cet exemple illustre la séparation ; les textes de dimensions sont indicatifs et devront être remplacés par les consignes métier exactes du produit.

```json
{
  "schemaVersion": 1,
  "product": {
    "id": "assistant-icare",
    "name": "Assistant ICARE",
    "shortName": "ICARE",
    "description": "Assistant méthodologique pour explorer les systèmes.",
    "tagline": "Dialogue maïeutique · représentation évolutive d’un système"
  },
  "presentation": {
    "workspaceTitle": "Dialogue maïeutique",
    "laboratoryTitle": "Référentiel ICARE",
    "navigation": {
      "home": "Dialogue",
      "prompts": "Prompts système",
      "inference": "Moteurs",
      "documents": "Référentiel"
    },
    "principles": [
      { "title": "Explorer", "description": "Faire émerger les représentations du système par le dialogue." },
      { "title": "Structurer", "description": "Organiser les éléments et les relations identifiés." },
      { "title": "Évaluer", "description": "Appliquer les dimensions ICARE définies par le produit." }
    ]
  },
  "capabilities": {
    "experiments": true,
    "collaboration": true,
    "promptLibrary": true,
    "workflowEditor": true,
    "transcription": true,
    "scoring": true,
    "documents": true,
    "comments": true
  },
  "collaboration": {
    "roles": [
      { "id": "owner", "label": "Propriétaire", "permissions": ["read", "write", "comment", "invite", "manage_members", "manage_project"] },
      { "id": "editor", "label": "Éditeur", "permissions": ["read", "write", "comment"] },
      { "id": "reviewer", "label": "Relecteur", "permissions": ["read", "comment"] },
      { "id": "viewer", "label": "Lecteur", "permissions": ["read"] }
    ],
    "defaultRole": "viewer",
    "requireOwnerApproval": true,
    "invitationLifetimeSeconds": 86400
  },
  "inference": {
    "tasks": [
      { "id": "conversation", "kind": "llm" },
      { "id": "voice-transcription", "kind": "transcription" },
      { "id": "icare-evaluation", "kind": "scoring", "profile": "icare-five-dimensions" }
    ]
  },
  "prompts": [
    { "id": "system", "name": "Prompt système ICARE", "kind": "system", "resource": "resources/system-prompt.md" }
  ],
  "scoringProfiles": [
    {
      "id": "icare-five-dimensions",
      "taskId": "icare-evaluation",
      "dimensions": [
        { "id": "i", "label": "I", "instructions": "Consignes métier de la dimension I.", "min": 0, "max": 1 },
        { "id": "c", "label": "C", "instructions": "Consignes métier de la dimension C.", "min": 0, "max": 1 },
        { "id": "a", "label": "A", "instructions": "Consignes métier de la dimension A.", "min": 0, "max": 1 },
        { "id": "r", "label": "R", "instructions": "Consignes métier de la dimension R.", "min": 0, "max": 1 },
        { "id": "e", "label": "E", "instructions": "Consignes métier de la dimension E.", "min": 0, "max": 1 }
      ]
    }
  ],
  "workflows": [
    { "id": "icare-dialogue", "resource": "resources/workflow.json" }
  ],
  "resources": {
    "systemPrompt": "resources/system-prompt.md",
    "methodGuide": "resources/guide-icare.md",
    "reference": "resources/icare-referentiel.md",
    "ontology": "resources/icare.json",
    "laboratoryCatalog": "resources/laboratory-catalog.json",
    "workflow": "resources/workflow.json"
  },
  "storage": {
    "productId": "assistant-icare",
    "legacySources": [
      { "kind": "indexeddb", "database": "icare-browser", "schemaVersion": 1 }
    ]
  },
  "compatibility": {
    "runtime": ">=0.1.0 <1.0.0"
  }
}
```

Le validateur vérifie les identifiants, les types de tâches, les capacités activées, les profils et leurs dimensions, les références de profil, les chemins relatifs et la compatibilité du runtime. La construction vérifie également que chaque ressource déclarée existe dans le paquet.

## 4. Ressources et fonctionnement hors ligne

Les chemins de ressources sont relatifs au paquet produit et doivent rester sous `resources/`. Les chemins absolus, URL externes, fragments, paramètres, traversées de répertoire et tentatives de remplacement du shell ou du logo RIC sont refusés.

La construction produit un manifeste de ressources hors ligne. Le service worker met en cache le shell, le fichier `product.json` et les ressources déclarées. Les produits doivent donc garder les ressources précachées d'une taille raisonnable ; une politique d'exclusion des gros médias pourra être ajoutée si nécessaire.

## 5. Assemblage et publication

Le dépôt du produit conserve `product.json` et ses ressources. Le script de construction accepte un répertoire produit externe. Il génère aussi le titre HTML, les métadonnées et le manifeste PWA (`name`, `short_name`, description et couleurs) à partir de la configuration, tout en conservant le logo RIC commun :
`PAILLASSE_PRODUCT_DIR=../Assistant-ICARE/product npm run build`.
Il prend le shell et le logo RIC depuis pAIllasse, puis assemble le `product.json` et les ressources du répertoire produit. Le dépôt contient un exemple assemblable dans `examples/minimal-product/`, vérifié par la CI.

Le modèle de publication inter-dépôts cible est :
1. récupérer une release/tag immuable de pAIllasse ;
2. vérifier la provenance et le checksum de l'artefact ;
3. récupérer le répertoire produit du dépôt spécialisé ;
4. exécuter le validateur de configuration et la vérification des ressources ;
5. construire le cache PWA et le manifeste de déploiement avec un identifiant de build unique ;
6. exécuter les tests du socle, les tests de configuration et les smoke tests du produit ;
7. publier un artefact complet sous une origine unique.

Le dépôt produit épinglera explicitement la version du runtime. Une mise à jour de pAIllasse sera une modification visible de cette dépendance, revue et testée comme telle. Le workflow inter-dépôts et la publication de releases restent à implémenter.

## 6. Secrets

Aucune clé API, aucun jeton de collaboration et aucun secret utilisateur ne doivent figurer dans `product.json` ou dans ses ressources statiques. Le manifeste ne contient que des identifiants de fournisseurs, des valeurs par défaut non sensibles et des références de capacité. Les secrets sont saisis et conservés dans le coffre local ou fournis par un service d'identité/gateway autorisé.
