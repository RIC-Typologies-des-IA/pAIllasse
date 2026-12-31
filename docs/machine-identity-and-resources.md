# Identité cryptographique des machines et ressources

## Modèle

- Une identité participante est une identité cryptographique stable (clé publique ECDSA P-256), indépendante du nom affiché.
- Une machine possède sa propre paire de clés. Son identifiant stable est `machine:<sha256(canonical-public-key)>`; il ne dépend ni du nom, ni de l'adresse IP, ni du navigateur.
- Une identité participante peut certifier plusieurs machines. Chaque machine conserve sa clé privée locale non exportable et reçoit un certificat signé par l'identité participante.
- Une demande de rattachement est éphémère, nonce aléatoire et durée de validité courte. Le QR code transporte le JSON de demande puis le certificat signé en retour ; le QR n'est pas lui-même une preuve, c'est la signature cryptographique qui l'est.
- Le nom de machine est un attribut mutable, défini après authentification. Il ne participe jamais au calcul de l'identifiant.

## Identité de ressource

Toute ressource dépendante d'une machine est qualifiée par l'identifiant de machine. Pour les moteurs : `engine:<machineId>:<localProfileId>`. Le même profil local sur deux machines donne deux identifiants distincts. Les catégories couvertes par le constructeur générique sont engine, profile, gateway, tool, runtime et device-resource.

## API livrée

- `ensureMachineIdentity`: création automatique au premier démarrage, conservation locale et idempotence.
- `renameMachine`: nommage conditionné à un callback d'autorisation d'authentification.
- `createMachineLinkRequest` / `approveMachineLinkRequest` / `acceptMachineLinkCertificate`: protocole de rattachement à une identité existante, adapté à un aller-retour QR. `encodeMachineLinkPayload` et `decodeMachineLinkPayload` fournissent le format JSON canonique à afficher ou scanner.
- `createMachineIdentityProof` / `verifyMachineIdentityProof`: preuve signée par la clé de la machine et chaînée au certificat de l'identité participante.
- `machineResourceId` / `inferenceEngineId`: identifiants déterministes et uniques dans l'espace global des machines.

## Sécurité et limites

La clé privée machine est non exportable et reste dans le stockage local. Le certificat de rattachement ne contient aucune clé privée. La demande est à usage unique et expire après cinq minutes. La révocation des machines, la rotation de clés, la récupération après perte de tous les appareils et l'interface de scan/affichage QR restent des étapes suivantes. Un QR code ne doit jamais être considéré comme une authentification sans vérification de signature.

## Portée de l'identité machine dans le navigateur

Dans cette implémentation web, une « machine » désigne une installation pAIllasse sur une origine et un profil de stockage navigateur donnés. Le navigateur ne fournit pas d'identifiant matériel stable et l'application n'essaie pas de fingerprint le matériel. Deux profils de navigateur sur le même ordinateur peuvent donc avoir deux identités de machine distinctes, puis être rattachés à la même identité participante par le protocole de certificat.

Les noms d'identité participante et de machine sont des métadonnées lisibles, jamais des identifiants. Le callback `authorize` des opérations de renommage doit être fourni par le futur adaptateur d'authentification ; cette tranche ne prétend pas implémenter un fournisseur de login.

## Invariant formelle

Le modèle `spec/InferenceBroker.tla` relie désormais chaque moteur abstrait à une machine et à un identifiant moteur global. `EngineIdentityIsMachineScoped` interdit qu'un même identifiant moteur global désigne deux machines distinctes ; les traces de runs et de branches conservent les deux identifiants. Le modèle est fini et sert à vérifier l'invariant de liaison, pas à prouver la sécurité cryptographique du protocole.

## Catalogue des moteurs

`browser/src/inference/engine-catalog.js` normalise les annonces de moteurs, vérifie que chaque `engineId` correspond exactement au `machineId` annoncé, fusionne les doublons sans accepter de substitution silencieuse et filtre les moteurs réellement disponibles par famille de tâches. Les profils locaux produisent des entrées `configured`, pas `available` : une disponibilité effective doit être confirmée par le runtime/broker. Les annonces distantes devront être authentifiées par une preuve machine et un grant avant d'être intégrées au catalogue ; la normalisation structurelle seule ne constitue pas une preuve de confiance.
