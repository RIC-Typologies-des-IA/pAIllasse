# ADR 0002 — Rendez-vous Nostr et transport WebRTC

- Statut : accepté pour l'expérimentation pAIllasse
- Date : 2026-12-24

## Contexte

La collaboration doit fonctionner sans serveur métier pAIllasse obligatoire et rester indépendante des applications spécialisées. Les relais Nostr peuvent servir à découvrir les pairs et à négocier une connexion, mais ne doivent pas devenir un stockage de projets ou de documents.

## Décision

1. **Identité durable du projet** : elle est indépendante des invitations et des sessions Nostr.
2. **Invitation** : un secret aléatoire de 256 bits permet de retrouver le rendez-vous. Il est transporté dans le fragment URL, pas dans le chemin ou la query HTTP. Il ne vaut pas adhésion au projet.
3. **Rendez-vous** : le sujet Nostr est un HMAC dérivé du secret d'invitation et de l'identifiant du projet. Le nom et l'identifiant du projet ne sont pas publiés dans les tags.
4. **Événements** : seuls des événements Nostr éphémères de kind 20000 sont utilisés pour les messages de rendez-vous. Ils ne constituent pas un journal durable.
5. **Confidentialité** : le contenu de signalisation est chiffré avec AES-GCM ; les événements sont signés avec une clé Nostr éphémère propre à la session.
6. **Messages** : le protocole transporte uniquement hello, offer, answer, ICE et bye. Les messages peuvent être adressés à une clé publique de session précise.
7. **Transport des données** : les documents, opérations CRDT, commentaires et contenus métier passent par les WebRTC DataChannels après négociation. L'audio est une capacité ultérieure, négociée séparément.
8. **Connectivité** : STUN/TURN est configurable. TURN ne devient pas un serveur métier et ne stocke pas l'historique.
9. **Autorisation** : le détenteur d'une invitation peut rejoindre le rendez-vous, mais le produit doit encore authentifier/autoriser le participant avant de lui ouvrir un canal de données. Le hub de synchronisation refuse par défaut les pairs sans décision explicite.
10. **Reconnexion** : une invitation peut être renouvelée sans changer l'identifiant durable du projet. Les opérations locales restent disponibles pendant une panne de relais ; la signalisation ne porte aucune donnée durable.

## Conséquences

- Une panne Nostr ne détruit ni l'identité du projet ni les opérations locales.
- Les relais voient des métadonnées de session et un sujet opaque, pas le contenu chiffré ni les documents.
- Les événements éphémères nécessitent que les participants soient abonnés simultanément ; le pair qui rejoint doit recevoir un nouveau hello ou une nouvelle offre.
- La révocation d'un membre et la politique des rôles restent dans le moteur d'accès pAIllasse et dans la configuration du produit.
- Les connexions inter-réseaux et les besoins TURN doivent être vérifiés sur de vrais réseaux, pas déduits d'un test local.

## Hors périmètre de cet ADR

Cet ADR ne définit pas encore le format définitif des grants signés, le modèle de clé durable du propriétaire, la fédération multi-organisation ni le protocole de présence.
