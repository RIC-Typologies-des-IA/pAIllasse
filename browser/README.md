# Client PWA pAIllasse

Le client est une application web statique. Il ne nécessite pas de serveur applicatif pour démarrer.

## Démarrer en local

Depuis la racine du dépôt :

```bash
python3 -m http.server 8000 --directory browser
```

Ouvrir ensuite `http://localhost:8000/`.

Ne pas ouvrir `index.html` directement depuis le système de fichiers. Le chargement des modules ES, le cache et le Service Worker nécessitent une origine HTTP ou HTTPS.

## Charger un produit

Sans paramètre, la PWA charge `product.json`, le descripteur générique pAIllasse.

Le paramètre `product` permet de charger un descripteur externe autorisé :

```text
http://localhost:8000/?product=./products/demo/product.json
```

Le descripteur est validé avant le rendu. Un résolveur d'URL relatif au descripteur est disponible et refuse les origines non autorisées ; le rendu des documents référencés n'est pas encore implémenté dans ce shell.

Pour l'environnement ICARE publié sur le même hôte GitHub Pages, le chemin cible pourra être :

```text
https://ric-typologies-des-ia.github.io/pAIllasse/?product=../Assistant-ICARE/browser/product.json
```

Ce chemin sera activé lorsque le descripteur ICARE aura été créé et validé dans le dépôt Assistant-ICARE.

## Vérifications

Depuis `browser/` :

```bash
npm install
npm test
npm run check
```

Les tests couvrent la validation du descripteur, l'absence de dépendance aux dimensions ICARE, les restrictions d'origine et le repli hors ligne sur une configuration précédemment mise en cache.

## Limites de cette première tranche

Cette version établit le shell PWA et le chargement déclaratif d'un produit. Les capacités d'inférence, de collaboration, d'expérimentation, de stockage et de migration ne sont pas encore extraites. Le manifeste d'installation porte encore le nom générique pAIllasse. La personnalisation du manifeste par produit sera traitée avec le parcours d'installation.
