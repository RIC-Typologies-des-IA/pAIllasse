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

L'enregistrement est explicite et protégé par un contrôle de révision dans une transaction IndexedDB : si un autre onglet a enregistré une version plus récente, l'écriture obsolète est refusée. Les documents sont privés, isolés par produit et identité locale ; ils ne sont pas partagés automatiquement avec un projet.

## Scoring des expériences

Le module `src/inference/scoring.js` évalue un texte à partir du profil `scoring` du produit. Il peut utiliser un fournisseur LLM générique ou un fournisseur dédié `task: scoring` tel que `http-scoring`. Les valeurs numériques, booléennes et catégorielles sont validées par les contrats d'inférence. `scoreExperimentOutput()` prépare les scores et leur provenance pour `recordExperimentRun()`. L'interface de scoring n'est pas encore exposée ; cette tranche fournit le contrat et le moteur utilisables par les runners.

## Collaboration

Le socle contient les primitives de collaboration : invitations avec secret dans le fragment URL, signalisation Nostr chiffrée, négociation WebRTC, synchronisation Yjs, identités ECDSA locales, grants et révocations signés, et journal d'opérations append-only. Le contrôle d'accès est refusé par défaut. Le suivi de présentation est raccordé aux vrais espaces Chat et Documents entre onglets de même origine ; le transport multi-appareils et l'orchestration complète des grants restent à finaliser.

## Présentation collaborative

Dans les espaces Chat et Documents, les contrôles de présentation sont disponibles dans la barre supérieure :

- **Présenter** crée une session et affiche un code à communiquer aux autres participants.
- **Rejoindre** permet de saisir le code depuis un autre onglet.
- **Suivre** applique la navigation partagée uniquement après consentement.
- **Quitter le suivi** restaure l'espace personnel ; **Reprendre** rejoint le dernier état partagé.
- Le présentateur peut inviter un participant comme co-présentateur. Après acceptation, celui-ci peut piloter la navigation.
- **Donner la main** propose le transfert au participant choisi ; celui-ci doit l'accepter. L'état et la séquence de présentation sont conservés.

Le transport actuel utilise `BroadcastChannel` : les participants doivent utiliser le même navigateur, la même origine et le même profil de navigation. La page `presentation-demo.html` reste disponible pour tester isolément le moteur de session.

**Limites importantes :** ce parcours n'est pas encore multi-appareils. Il ne met pas en œuvre le transport WebRTC de présentation ni l'autorisation des participants par grants signés de projet. Seules les routes Chat/Documents sont partagées : aucun identifiant de conversation, de document privé ou contenu personnel n'est transmis. Les espaces personnels sont conservés dans le DOM pendant le suivi, y compris les modifications non enregistrées.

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
