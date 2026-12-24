# Cartographie de l'extraction de la PWA Assistant-ICARE

Statut : première cartographie source, établie à partir de `browser/app.js`, des modules importés et des tests existants. Les catégories indiquent une destination cible, pas un déplacement déjà effectué.

## 1. Modules de fondation réutilisables

| Fichier actuel | Réutilisable | Travail nécessaire avant extraction |
|---|---|---|
| `inference.js` | Adaptateurs chat, catalogues, audio, conversion WAV, protocoles OpenAI-compatible et Anthropic | Retirer l'origine ICARE codée dans l'erreur CORS ; généraliser le routage par type de tâche ; isoler les particularités fournisseur ; ajouter tests de contrat par capacité |
| `experiments.js` | Branches, snapshots de configuration, runs, filiation, suppressions de sous-arbres | Remplacer le delta de scoring I/C/A/R/E codé en dur par une comparaison générique des clés fournies par le profil |
| `branch-navigation.js` | Navigation et validation des lignées de branches | Déplacer avec ses tests ; vérifier les invariants de suppression et de replay |
| `workflow-engine.js` | Exécution de graphes d'étapes et validation | Auditer les types de nœuds, séparer les interfaces d'exécution des adaptateurs métier |
| `workflow-editor.js` | Édition graphique des workflows | Découpler des sélecteurs DOM ICARE et des types de nœuds métier ; conserver les tests d'interface |
| `text-annotations.js` | Ancres de sélection et résolution de commentaires | Extraction directe probable ; préserver la version d'ancre et l'encodage UTF-16 |
| `component-runtime.js` | Chargement, validation des manifestes WASM/WIT, contrôle des capacités | Retirer les libellés ICARE ; enregistrer les composants disponibles par runtime ; conserver le refus par défaut des capacités non accordées |
| `markdown.js` | Rendu Markdown, assainissement HTML, coloration et diagrammes | Garder les dépendances et la politique de sécurité explicites ; ne pas relâcher la sanitization |
| `pdf-processing.js` | Extraction PDF et OCR navigateur | Vérifier que les chemins d'assets et workers sont relatifs au shell pAIllasse |
| `credentials.js` | Coffre Web Crypto pour secrets fournisseur | Le brancher sur le stockage namespacé du produit ; ne jamais déplacer de secrets vers le manifeste statique |
| `pwa.js` | Cycle de mise à jour et rechargement sûr | Retirer les messages ICARE et paramétrer le chemin de service worker / scope |
| `navigation-state.js` | Persistance de la navigation | Paramétrer le namespace et prévoir une lecture de l'ancienne clé ICARE pendant la transition |

## 2. Modules à scinder

| Fichier actuel | Partie générique | Partie Assistant-ICARE |
|---|---|---|
| `scoring.js` | Contrat d'exécution d'une tâche, routage, normalisation et gestion d'erreur | Questions I/C/A/R/E, endpoint Lemonade `systemone` et interprétation du score |
| `scoring-radar.js` | Agrégation et comparaison de vecteurs selon un profil | Ordre et libellés I/C/A/R/E, présentation du radar ICARE |
| `gateway-config.js` | Configuration de gateways, capacités, routes et credentials | Hypothèses propres au fournisseur Lemonade pour le scoring ICARE |
| `laboratory.js` | Éditeur de documents, commentaires, versions, brouillons et bibliothèque | Catalogue ICARE, règles de contribution ICARE, référentiel et prompts de méthode |
| `agent.js` | Boucle agentique, traces, appel de fonctions, redaction des secrets | Descriptions et schémas des outils ICARE |
| `workspace-tools.js` | Aucun déplacement direct recommandé avant séparation des ports d'outils | Ontologie, propositions, relations, dimensions et règles de validation ICARE |

## 3. Éléments à remplacer dans le shell pAIllasse

Les fichiers suivants ne doivent pas être copiés comme interface générique : `app.js`, `index.html`, `styles.css`, `manifest.webmanifest`, `sw.js` et `version.js`. Ils contiennent les titres, le dialogue, le radar I-C-A-R-E, les libellés du laboratoire et les chemins de ressources du produit.

Le shell pAIllasse doit fournir les zones communes et monter des espaces fonctionnels à partir de capacités déclarées. Le produit choisit les espaces visibles, leurs titres et leurs ressources ; il ne remplace pas l'identité institutionnelle RIC.

## 4. Données et stockage observés

Le module `storage.js` ouvre `icare-browser` version 1 avec les magasins `projects`, `turns` et `settings`. Le code applicatif ajoute des enregistrements et clés pour :
- projets et tours de conversation ;
- espace de travail et documents de référence ;
- branches, exécutions et instantanés expérimentaux ;
- configuration des fournisseurs et routes ;
- coffre chiffré des credentials ;
- état de navigation et visibilité des radars ;
- bibliothèque et brouillons du laboratoire ;
- pièces jointes et stockage de composants.

Cette liste n'est pas encore exhaustive. Avant l'adaptateur d'import, rechercher toutes les écritures et lectures IndexedDB, localStorage, CacheStorage et fichiers exportés, puis documenter les formats JSON réels et leurs versions.

La migration du navigateur ICARE devra être testée avec un profil de navigateur contenant plusieurs projets, des pièces jointes, des branches et des credentials chiffrés. L'import ne doit pas nécessiter de transmettre les secrets au serveur ou à la CI.

## 5. Ordre de migration proposé

1. Contrat produit et shell PWA (première tranche déjà amorcée dans pAIllasse).
2. Stockage namespacé et lecture seule de l'ancien espace ICARE ; pas encore d'écriture sur l'ancien schéma.
3. Annotations, Markdown, composants et navigation génériques.
4. Adaptateurs d'inférence et configuration des tâches.
5. Harnais d'expérimentation et workflow génériques.
6. Éditeur/laboratoire générique, puis ressources ICARE comme configuration.
7. Scoring générique et profil ICARE séparé.
8. Collaboration : primitives CRDT, journal, transport et politique produit.
9. Assemblage du produit ICARE et tests de non-régression.
10. Retrait progressif de l'ancienne PWA seulement après comparaison fonctionnelle et validation de la reprise des données.

## 6. Garde-fous

- Ne pas copier `app.js` ou `laboratory.js` dans le socle en les renommant simplement.
- Ne pas garder de constantes I/C/A/R/E dans le cœur générique.
- Ne pas changer le nom de la base historique ICARE au premier démarrage de pAIllasse.
- Ne pas importer automatiquement les clés chiffrées si la clé Web Crypto correspondante n'est pas présente.
- Ne pas confondre présence d'un export avec preuve qu'il est complet et restaurable.
- Conserver les tests de comportement qui ont protégé les bugs précédemment corrigés, en les répartissant entre socle et produit.
