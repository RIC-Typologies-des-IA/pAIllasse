# ADR 0003 — Identité durable et grants d'accès signés

- Statut : accepté pour l'expérimentation pAIllasse
- Date : 2026-12-24

## Contexte

Les clés Nostr utilisées pour le rendez-vous sont éphémères. Elles identifient une session, pas durablement une personne ou une organisation. De même, le secret d'une invitation permet de retrouver un rendez-vous, mais ne doit pas conférer automatiquement les droits sur un projet.

Le moteur de collaboration doit rester générique ; chaque produit déclare ses rôles et permissions.

## Décision

1. Chaque projet possède une identité propriétaire ECDSA P-256 dont la clé publique est la racine de confiance.
2. Chaque profil navigateur possède une identité participante ECDSA P-256 persistante.
3. Les clés privées sont stockées chiffrées avec le coffre de credentials AES-GCM existant, puis réimportées en clés de signature non exportables. Les clés publiques sont publiées en JWK.
4. Une preuve de session signée lie l'identité durable au projet, à la clé Nostr éphémère et à l'identifiant de session Nostr, avec nonce et horodatage.
5. Le propriétaire signe les grants d'accès. Un grant associe une clé participante à un rôle et à un sous-ensemble des permissions de ce rôle.
6. Les rôles et permissions sont déclarés dans la configuration du produit ; le runtime ne code pas en dur la sémantique métier des rôles.
7. Le rôle propriétaire découle de la possession de la clé racine du projet. Il ne peut pas être accordé par un grant ordinaire.
8. Les révocations sont signées par le propriétaire et ajoutées comme opérations append-only.
9. Le callback `authorizePeer` est obligatoire. Sans décision positive après vérification de la preuve et du grant, le pair n'est pas connecté.
10. Les identités sont stockées dans `settings`, les grants/révocations dans `operations`, et les secrets privés dans le coffre existant. Aucun changement de version IndexedDB n'est requis.

## Conséquences

- L'invitation et l'autorisation sont deux mécanismes distincts.
- Les relais Nostr ne deviennent pas un registre d'identité ni un stockage de documents.
- Les rôles sont réutilisables par Assistant ICARE ou par un autre produit sans importer de logique ICARE dans pAIllasse.
- Les écritures sont additives ; les données existantes et la version de schéma IndexedDB sont préservées.
- La clé d'identité reste liée au profil local tant qu'un mécanisme d'export/restauration n'est pas livré.
- Une révocation n'est effective sur une réplique distante qu'après sa propagation et sa vérification. La propagation hors ligne reste à construire.
- La perte du profil navigateur sans sauvegarde peut entraîner la perte de la clé propriétaire ; l'interface d'export/restauration est donc un préalable à une activation de production.
