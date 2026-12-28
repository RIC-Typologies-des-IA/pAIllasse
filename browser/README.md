# Client PWA pAIllasse

Le client est une application web statique, installable et utilisable hors ligne pour son interface. Il ne nécessite pas de serveur applicatif pour démarrer.

## Démarrer en local

Depuis la racine du dépôt :

```bash
python3 -m http.server 8000 --directory browser
```

Ouvrir ensuite `http://localhost:8000/`. Ne pas ouvrir `index.html` directement depuis le système de fichiers : les modules, le cache et le Service Worker nécessitent une origine HTTP ou HTTPS.

## Configurer un moteur et discuter

Le bouton **Moteurs** permet d'ajouter un profil OpenAI, OpenRouter, Anthropic, Ollama, LM Studio ou Lemonade. Le catalogue du fournisseur peut être interrogé pour choisir un identifiant de modèle exact. Les métadonnées explicites du catalogue servent à qualifier les capacités ; une capacité non documentée reste « inconnue » et n'est pas déduite du nom du modèle.

Les profils ne contiennent jamais les clés API. Les secrets saisis sont chiffrés localement avec AES-GCM et une clé Web Crypto non exportable conservée dans IndexedDB. Ce mécanisme protège le stockage au repos, mais ne constitue pas un coffre-fort contre du JavaScript malveillant exécuté sur la même origine. Les appels aux fournisseurs partent directement du navigateur : l'API distante doit autoriser CORS pour l'origine de l'application.

Les conversations de cette première interface sont personnelles et privées sur cet appareil. La sélection du moteur et du modèle est conservée par conversation. La synchronisation de conversations entre membres d'un projet n'est pas encore exposée dans l'interface.

## Charger un produit

Sans paramètre, la PWA charge `product.json`, le descripteur générique pAIllasse.

Le paramètre `product` permet de charger un descripteur externe autorisé :

```text
http://localhost:8000/?product=./products/demo/product.json
```

Le descripteur est validé avant le rendu. Les ressources relatives sont résolues par rapport à son URL et les origines non autorisées sont refusées.

## Bibliothèque de prompts

Le chat propose un sélecteur de prompt par conversation. Les prompts intégrés au descripteur produit sont en lecture seule ; les prompts personnels peuvent être créés, renommés, modifiés et supprimés. Ils sont conservés dans l'espace de travail local IndexedDB, sans clé API ni secret dans leur contenu. Le prompt sélectionné est enregistré sur la conversation et envoyé comme message système au fournisseur. Les prompts de scoring ne sont pas proposés comme prompts de chat.

## Documents personnels

Le bouton **Mes documents** ouvre un éditeur distinct du chat et des documents de produit. Les documents personnels utilisent un modèle à blocs stable : paragraphes, titres, citations, code, listes, séparateurs et tableaux. Les blocs peuvent être ajoutés, déplacés, modifiés et supprimés ; le document peut être exporté en Markdown.

L'enregistrement est explicite et protégé par un contrôle de révision dans une transaction IndexedDB : si un autre onglet a enregistré une version plus récente, l'écriture obsolète est refusée. Les documents sont privés, isolés par produit et identité locale ; ils ne sont pas partagés automatiquement avec un projet. Une sélection textuelle peut être transmise explicitement au chat : le contexte documentaire est affiché avant envoi et reste retirable. Depuis un document personnel ou un document partagé de projet, la sélection conserve sa provenance (identifiant du projet, ressource et bloc) dans le contexte présenté au modèle. Aucun contenu n'est envoyé automatiquement : l'utilisateur formule et valide sa demande dans le chat.

## Scoring des expériences

Le module `src/inference/scoring.js` évalue un texte à partir du profil `scoring` du produit. Il peut utiliser un fournisseur LLM générique ou un fournisseur dédié `task: scoring` tel que `http-scoring`. Les valeurs numériques, booléennes et catégorielles sont validées par les contrats d'inférence. `scoreExperimentOutput()` prépare les scores et leur provenance pour `recordExperimentRun()`. L'interface de scoring n'est pas encore exposée ; cette tranche fournit le contrat et le moteur utilisables par les runners.

## Collaboration

Le socle contient les primitives de collaboration : invitations avec secret dans le fragment URL, signalisation Nostr chiffrée, négociation WebRTC, synchronisation Yjs, identités ECDSA locales, grants et révocations signés, et journal d'opérations append-only. Un adaptateur Yjs expérimental mappe désormais le modèle documentaire à blocs sur des structures CRDT : textes de blocs et cellules en Y.Text, ordre et lignes en Y.Array, attributs en Y.Map. Il est validé par des tests de convergence entre deux répliques. Un adaptateur complémentaire conserve aussi des fils de commentaires partagés avec des positions relatives Yjs ; Une session de composition relie maintenant le journal IndexedDB, les adaptateurs et le hub WebRTC avec accès local vérifié et autorisation obligatoire de chaque pair. Une salle documentaire relie maintenant cette session au maillage WebRTC existant : l'autorisation distante précède l'attachement du canal, et les mises à jour de blocs/commentaires traversent le hub Yjs. Le test de salle vérifie la synchronisation de bout en bout avec deux répliques simulées. L'espace Projet expose la création et l'acceptation d'invitations, la bibliothèque documentaire multi-documents, des collections partagées et un éditeur collaboratif riche. Le catalogue est une ressource Yjs distincte des contenus documentaires ; les documents peuvent être classés dans une collection ou rester sans collection. Créer une collection et déplacer un document sont des opérations synchronisées, sans déplacer ni réécrire le journal du document. La présence indique les pairs et les états de connexion, sans accorder de droits. Les sélections textuelles sont diffusées sur un canal de présence éphémère, distinct des mises à jour Yjs persistées ; leurs positions relatives suivent les modifications concurrentes du texte et sont supprimées à la déconnexion. Cette capacité est annoncée explicitement pendant la négociation : les clients plus anciens qui ne l'annoncent pas continuent à synchroniser les documents sans recevoir de trames de présence. Les positions sont encodées comme positions relatives Yjs, ce qui évite de diffuser des offsets absolus devenus faux après une édition concurrente. Le contrôle d'accès est refusé par défaut. Les curseurs/sélections distants, la reconnexion durable sans nouvelle invitation et les essais sur plusieurs appareils avec de vrais relais restent à finaliser.

## Présentation collaborative (banc d'essai)

Depuis l'application, utiliser le bouton **Tester la présentation**, ou ouvrir directement `presentation-demo.html`. Le banc d'essai utilise désormais `BroadcastChannel` : chaque onglet est un participant indépendant, et les commandes de navigation du présentateur sont réellement propagées aux onglets qui ont choisi de suivre. Le suiveur peut quitter puis reprendre le suivi ; sa route personnelle est restaurée. Les participants peuvent être promus co-présentateurs et le transfert de main conserve l'état courant.

Pour tester : ouvrir la page dans un premier onglet, créer une session avec un code, puis ouvrir la même page dans un second onglet avec ce code et rejoindre la session. Cliquer sur **Suivre la présentation** dans le second onglet, puis naviguer depuis le premier : la route doit changer dans le second. Le banc d'essai vérifie également le retour à l'interface personnelle et la reprise au dernier état partagé.

**Limite importante :** ce transport est inter-onglets et limité à la même origine/navigateur. Il ne constitue pas encore le transport WebRTC entre appareils, ni une validation des grants signés d'un projet réel. Il ne transmet aucune donnée de document ou de projet.

## Développement et déploiement

Depuis `browser/` :

```bash
npm install
npm run build
npm test
npm run check
```

Le build génère `app.bundle.js`, `collaboration.bundle.js`, `presentation-demo.bundle.js` et le site statique dans `dist/`. Le workflow GitHub Actions construit et valide `dist/` avant publication. Pour le premier déploiement, un administrateur doit activer GitHub Pages dans **Settings → Pages** et choisir **GitHub Actions** comme source. Tant que ce réglage manque, la CI valide le build et signale que la publication est ignorée.

Les endpoints distants doivent utiliser HTTPS. HTTP est accepté uniquement sur localhost/loopback pour les services locaux.


### Espace Projet collaboratif

L'espace Projet fournit une bibliothèque documentaire partagée par un catalogue Yjs distinct des contenus documentaires. Un projet peut contenir plusieurs documents, chacun disposant de sa propre ressource collaborative et de son journal append-only. Le document historique main-document est référencé à l'initialisation du catalogue, sans migration ni réécriture de son contenu.

Les propriétaires et participants autorisés peuvent créer, ouvrir et renommer des documents selon leur permission write. L'archivage masque une entrée du catalogue sans supprimer l'historique du document. La présence en direct expose les pairs autorisés, les connexions en cours et les canaux connectés ; elle ne confère aucun droit.

L'éditeur rend les paragraphes, titres, citations, blocs de code, listes, séparateurs et tableaux modifiables. Les cellules, lignes et colonnes des tableaux utilisent des opérations Yjs granulaires ; les tableaux conservent au minimum deux lignes et une colonne. Les commentaires ancrés restent disponibles sur les blocs textuels.

Les propriétaires peuvent émettre des paquets signés, consulter les grants et révoquer les accès. Les secrets d'invitation ne sont jamais persistés dans IndexedDB. Une nouvelle invitation reste nécessaire après rechargement. Les limites et le modèle de ressources sont détaillés dans `docs/collaborative-block-documents.md`.
