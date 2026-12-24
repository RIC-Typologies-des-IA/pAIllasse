# Contrat de configuration d'un produit

Statut : conception v1, avant implémentation du chargeur et du validateur.

## 1. Principe

Un produit est un paquet déclaratif livré avec une version identifiée du runtime pAIllasse. Le fichier racine est `product.json`. Les contenus métier (prompts, référentiels, ontologies, payloads, workflows) sont des ressources versionnées référencées par chemin relatif dans ce paquet.

La configuration ne peut pas exécuter de JavaScript arbitraire. Elle sélectionne des capacités enregistrées dans le runtime et leur fournit des données validées. Une extension exécutable devra être un module explicitement enregistré et versionné, jamais un script téléchargé implicitement depuis un manifeste.

## 2. Forme logique

La première version du contrat distinguera :

- `schemaVersion` : version du contrat de configuration ;
- `product` : identifiant stable, nom, nom court, description et textes d'accueil ;
- `presentation` : titres, libellés, espaces visibles et variables de thème autorisées ;
- `capabilities` : capacités activées parmi celles proposées par le runtime ;
- `inference` : tâches déclarées et valeurs de routage/modèles par défaut, sans secrets ;
- `scoringProfiles` : profils de scoring métier indépendants du moteur choisi ;
- `workflows` : ressources de workflow et paramètres métier ;
- `resources` : références relatives vers les prompts, documents, ontologies et contenus ;
- `storage` : identifiant stable du produit et éventuelles sources historiques explicitement importables ;
- `compatibility` : plage de versions du runtime supportées.

Le logo RIC et la mention institutionnelle du Laboratoire IA sont des éléments du shell pAIllasse, pas des ressources substituables par le produit. Le produit peut définir son nom, son sous-titre, ses textes et un accent visuel dans les limites du thème commun.

## 3. Exemple conceptuel ICARE

Cet exemple illustre la séparation ; il ne constitue pas encore le fichier de production.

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
    "workspaceTitle": "Dialogue ICARE",
    "laboratoryTitle": "Laboratoire d’évolution et de personnalisation",
    "accent": "ric-blue"
  },
  "capabilities": {
    "experiments": true,
    "collaboration": true,
    "promptLibrary": true,
    "workflowEditor": true,
    "transcription": true,
    "scoring": true
  },
  "inference": {
    "tasks": [
      { "id": "conversation", "kind": "llm" },
      { "id": "voice-transcription", "kind": "transcription" },
      { "id": "icare-evaluation", "kind": "scoring", "profile": "icare-five-dimensions" }
    ]
  },
  "scoringProfiles": [
    {
      "id": "icare-five-dimensions",
      "taskId": "icare-evaluation",
      "dimensionsResource": "resources/scoring-payload.json"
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
    "laboratoryCatalog": "resources/laboratory-catalog.json"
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

## 4. Validation

Le chargeur devra rejeter avant le démarrage :
- une version de schéma inconnue ;
- un identifiant produit invalide ou dupliqué ;
- une capacité inconnue ;
- une ressource absente, absolue ou sortant du répertoire du produit ;
- une tâche d'inférence dont le type n'est pas supporté ;
- un profil de scoring référencé mais absent ;
- un workflow dont le schéma ou les capacités requises ne sont pas disponibles ;
- une plage de compatibilité qui ne contient pas la version du runtime.

Les erreurs doivent nommer le chemin de configuration fautif. Le produit ne doit pas démarrer silencieusement avec une configuration partielle qui modifierait le comportement métier.

## 5. Assemblage et publication

Le dépôt du produit conserve `product.json` et ses ressources. Son workflow CI :
1. récupère une release/tag immuable de pAIllasse ;
2. vérifie la provenance et le checksum de l'artefact ;
3. copie le paquet produit dans le répertoire d'assemblage ;
4. exécute le validateur de configuration ;
5. construit le cache PWA et le manifeste de déploiement avec un identifiant de build unique ;
6. exécute les tests du socle, les tests de configuration et les smoke tests du produit ;
7. publie un artefact complet sous une origine unique.

Le dépôt produit épingle explicitement la version du runtime. Une mise à jour de pAIllasse est une modification visible de cette dépendance, revue et testée comme telle.

## 6. Secrets

Aucune clé API, aucun jeton de collaboration et aucun secret utilisateur ne doivent figurer dans `product.json` ou dans ses ressources statiques. Le manifeste ne contient que des identifiants de fournisseurs, des valeurs par défaut non sensibles et des références de capacité. Les secrets sont saisis et conservés dans le coffre local ou fournis par un service d'identité/gateway autorisé.
