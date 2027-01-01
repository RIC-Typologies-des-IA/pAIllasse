# Implémentation du registre de harnais

Cette première tranche ajoute un registre exécutable au client pAIllasse, sans changer le schéma IndexedDB et sans toucher aux données existantes.

## Contrat

- Un harnais est un manifeste schemaVersion 1 avec un graphe exécutable, une version et des composants.
- Chaque composant est épinglé par identifiant, version et empreinte SHA-256.
- Les dépendances sont explicites, résolues dans le manifeste et contrôlées contre toute substitution ; les cycles sont refusés.
- Les composants embarqués exigent une autorisation explicite de redistribution. Les composants externes exigent un grantRef indépendant.
- Les champs de secrets et credentials sont refusés. Les références opaques vers des credentials restent hors manifeste.
- Le rapport de validation est lié à l'empreinte du manifeste exact.

## API

normalizeHarnessDefinition valide et normalise le manifeste.
validateHarnessDefinition calcule l'empreinte et produit le rapport.
publishHarnessRelease publie un release immuable et déplace le pointeur actif dans une transaction IndexedDB unique avec compare-and-swap.
loadHarnessRelease, listHarnessReleases et loadActiveHarnessRelease lisent l'historique.
promoteHarnessRelease active un release déjà validé ; le rollback est la promotion explicite d'un release antérieur.
executeHarnessRelease vérifie à nouveau l'empreinte avant exécution et enrichit chaque événement de workflow avec l'identité du release, l'empreinte, les références algorithmiques et la résolution runtime fournie par l'appelant.

## Garanties et limites

L'historique de releases est append-only par clé unique ; la promotion ne réécrit pas les releases antérieurs. Le compare-and-swap empêche deux publications concurrentes de déplacer le pointeur à partir du même état observé. La validation structurelle ne prouve pas qu'un grant externe est encore valide au moment de chaque exécution : le broker d'inférence doit refaire ce contrôle au dispatch. Les signatures cryptographiques, le stockage/réplication des blobs et la résolution de grants entre pairs ne sont pas encore implémentés ici. L'API est donc un socle local exécutable, pas encore un registre fédéré de production.


## Rattachement des moteurs à leur machine

Un composant de type `engine` doit obligatoirement déclarer `machineId` et `engineId`. La forme canonique est `engine:<machineId>:<componentId>`. Un moteur sans identité de machine, ou dont l'identifiant global ne correspond pas à cette machine, rend le manifeste invalide. Les événements d'exécution conservent l'identifiant moteur et l'identifiant machine déclarés, ainsi que les identifiants effectifs résolus par le broker. Cela distingue le moteur demandé du moteur réellement exécuté en cas de délégation ou de fallback.
