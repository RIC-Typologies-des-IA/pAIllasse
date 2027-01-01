# pAIllasse

**pAIllasse** est le socle PWA expérimental et collaboratif du Laboratoire IA du Réseau Intelligence de la Complexité (RIC).

Le projet fournit une application générique pour configurer des moteurs d'inférence, conduire des expérimentations et travailler à plusieurs. Il ne contient pas la méthode métier d'une expérimentation particulière : celle-ci est apportée par une configuration de produit.

Le logo et l'identité institutionnelle du RIC appartiennent au socle pAIllasse. Les titres, textes, prompts, méthodes, workflows métier et profils de scoring propres à une expérimentation sont déclarés dans sa configuration.

## Responsabilités du socle

- Progressive Web App, interface commune, identité RIC et fonctionnement hors ligne.
- Découverte, configuration et routage des moteurs d'inférence (LLM, transcription, scoring et capacités futures).
- Chat privé local avec sélection du fournisseur et du modèle par conversation.
- Harnais d'expérimentation : variantes, branches, exécutions, comparaisons et traçabilité.
- Collaboration temps réel : invitations, signalisation Nostr, WebRTC, synchronisation Yjs, identités et contrôle cryptographique des accès.
- Édition de prompts, documents, workflows et annotations génériques.
- Contrat versionné de configuration des produits et points d'extension.

## Hors du socle

Les méthodes, référentiels, ontologies, prompts métier, dimensions de scoring et règles de validation propres à une expérimentation restent dans le dépôt qui définit ce produit.

## Architecture et état du projet

Le dépôt démarre volontairement sur un socle propre. L'extraction depuis les produits spécialisés se fait par responsabilités et contrats, pas par copie globale de leur répertoire PWA.

Lire [le contrat de présentation collaborative](docs/collaborative-presentation-contract.md), [le moteur de scoring expérimental](docs/experiment-scoring.md), [les documents personnels à blocs](docs/personal-block-documents.md), [les frontières entre le socle et les produits](docs/architecture-boundaries.md), le [contrat de configuration produit](docs/product-configuration.md), le [contrat d'inférence générique](docs/inference-contract.md), le [contrat d'expérimentation et de workflow](docs/experiment-workflow-contract.md), le [contrat d'espace de travail, de prompts et d'annotations](docs/workspace-contract.md), le [contrat de stockage](docs/storage-contract.md) et la [stratégie de reprise des données historiques](docs/data-migration.md).

Les données historiques sont copiées vers le stockage pAIllasse sans modifier ni supprimer la base source. La reprise des données historiques est déclenchée uniquement pour le produit correspondant au descripteur chargé. Les conversations et documents personnels restent privés et locaux ; la présentation collaborative est intégrée aux espaces Chat/Documents entre onglets de même origine, sans partager les identifiants ou contenus privés. Le transport multi-appareils et l'autorisation des participants par grants signés restent à finaliser.

## Développement

Depuis le répertoire `browser` :

```bash
npm install
npm run build
npm test
npm run check
```

Le build produit les bundles PWA et un répertoire `dist/` prêt à être publié comme site statique. Le workflow GitHub Pages construit ce répertoire sur chaque mise à jour de `main`. Avant le premier déploiement, un administrateur doit activer GitHub Pages dans **Settings → Pages** et choisir **GitHub Actions** comme source ; tant que ce réglage manque, les tests et le build passent mais la publication est explicitement ignorée.

Les capacités peuvent être raccordées directement depuis le navigateur ou via plusieurs gateways indépendantes. Les gateways sont identifiées par machine, exposent un manifeste versionné de capacités et exigent une session authentifiée ainsi qu'un grant par capacité. Le registre, le routeur, le client et le gestionnaire de requêtes serveur génériques sont dans `browser/src/gateways/`; le [protocole gateway](docs/gateway-protocol.md) décrit le contrat d'invocation. Les fournisseurs directs distants doivent autoriser l'origine pAIllasse par CORS et utiliser HTTPS ; HTTP n'est accepté que pour les services locaux.

## Modèle documentaire et versionnage

Le [modèle documentaire formel](docs/documentary-domain-model.md) définit les ressources, documents multi-formats, versions immuables, branches de conversations, harnais exécutables composables (contrats partagés des produits), expériences, droits personnels/d'équipe/publics et dérivations historiques. Les [transitions d'état et protocoles de partage](docs/documentary-state-transitions.md) spécifient les opérations atomiques, la révocation prospective et le partage monolithique d'une expérience. Le noyau de sûreté est modélisé dans [DocumentaryLifecycle.tla](spec/DocumentaryLifecycle.tla). Le gel des versions de harnais pendant les exécutions est vérifié dans [HarnessPinning.tla](spec/HarnessPinning.tla), et la fermeture de dépendances, le partage embarqué/externe et le blocage après révocation dans [HarnessBundle.tla](spec/HarnessBundle.tla). Le routage collectif, le repli entre moteurs de pairs et la traçabilité par sous-étape sont spécifiés dans [InferenceBroker.tla](spec/InferenceBroker.tla). Le [modèle de capacités et de gateways multiples](docs/gateway-capability-model.md), vérifié dans [GatewayFabric.tla](spec/GatewayFabric.tla), couvre le routage indépendant, les catalogues, les connexions, les grants et la révocation prospective. Le [protocole d'invocation des gateways](docs/gateway-protocol.md) définit les échanges côté client/serveur. Ces cinq modèles sont contrôlés par TLC en CI. Une [recherche industrielle et académique sur l'évolution et le partage des harnais](docs/harness-sharing-research.md) documente les pratiques comparées et les décisions de conception.


## Gateway personnelle et coffre de credentials

La gateway personnelle pAIllasse est un processus facultatif qui conserve les credentials fournisseurs hors de la PWA et expose des capacités limitées par appairage. La PWA continue de fonctionner sans installation ; l'installation locale est un choix de sécurité et d'infrastructure. Le modèle formel et le premier paquet expérimental sont documentés dans [docs/personal-gateway.md](docs/personal-gateway.md), [research/gateway-credential-brokers.md](research/gateway-credential-brokers.md) et [gateway/README.md](gateway/README.md).
