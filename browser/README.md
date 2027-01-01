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

Le socle contient les primitives de collaboration : invitations avec secret dans le fragment URL, signalisation Nostr chiffrée, négociation WebRTC, synchronisation Yjs, identités ECDSA locales, grants et révocations signés, et journal d'opérations append-only. Les adaptateurs Yjs pour documents à blocs et commentaires ancrés sont testés entre répliques ; ils restent des couches de données, sans activation autonome du partage. Le contrôle d'accès est refusé par défaut. L'orchestration complète dans un parcours utilisateur, la découverte de pairs et les essais avec de vrais relais restent à finaliser.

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

Une session collaborative persistante compose les adaptateurs Yjs, le journal IndexedDB append-only et le hub de synchronisation ; elle vérifie l'accès local et l'autorisation de chaque pair avant l'attachement d'un canal.

Une salle collaborative relie cette session au maillage WebRTC existant ; les canaux ne sont attachés qu'après autorisation du pair, et la fermeture arrête également la signalisation chiffrée.

Une première expérience Projet permet de créer un projet, de copier une clé publique participante, d'émettre un paquet d'invitation signé pour une identité précise, puis d'ouvrir une salle documentaire WebRTC. Les secrets d'invitation ne sont jamais persistés dans IndexedDB.

La gouvernance des projets permet de consulter les grants signés et de révoquer un accès ; les événements de révocation sont conservés dans le journal append-only et vérifiés à chaque nouvelle connexion.

Les projets disposent d'une bibliothèque documentaire partagée, d'une présence éphémère et d'un éditeur riche avec tableaux collaboratifs.

### Collections partagées

La bibliothèque de projet permet de créer des collections et d'y classer les documents partagés. Les collections et les affectations sont conservées dans le catalogue Yjs ; déplacer un document ne modifie ni sa ressource documentaire ni son historique. Les documents existants restent dans « Sans collection » tant qu'un participant autorisé ne les classe pas.


### Sélections collaboratives éphémères

Les participants autorisés peuvent partager leur sélection textuelle ou leur curseur dans un bloc documentaire. Cette présence utilise une trame binaire distincte des mises à jour Yjs, une capacité optionnelle négociée lors du rendez-vous WebRTC et des positions relatives Yjs qui suivent les insertions concurrentes. Elle n'est ni enregistrée dans IndexedDB ni ajoutée au journal append-only ; elle est supprimée à la fermeture du canal. Les clients qui n'annoncent pas la capacité continuent à synchroniser les documents sans recevoir de trames de présence.
