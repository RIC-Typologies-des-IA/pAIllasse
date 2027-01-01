# pAIllasse Personal Gateway

This package contains a runnable personal gateway service and its enrollment tooling. It is not yet a signed desktop installer or an OS-keychain-integrated distribution.

## Current modules

- src/secret-vault.mjs: encrypted AES-256-GCM vault, scrypt key derivation, atomic writes, private file permissions, idle lock.
- src/local-server.mjs: exact-origin and exact-host HTTP boundary, loopback HTTP / LAN HTTPS enforcement, one-time pairing codes, scoped short-lived sessions, self-revocation.
- src/provider-adapter.mjs: server-side alias-to-provider resolution; injects credentials from the vault and rejects client-supplied secrets or upstream destinations.
- src/network-capability-handlers.mjs: authenticated NOSTR discovery and short-lived TURN credential issuance.
- src/document-storage.mjs: immutable SHA-256 content-addressed document objects with per-operation authorization.
- src/document-storage-config.mjs: strict project/resource/participant ACL parsing for the CLI.
- src/runtime.mjs: composes the vault, shared pAIllasse gateway protocol, local session authority and independently advertised provider, network and storage capabilities.
- scripts/vault.mjs: terminal-only vault initialization, credential provisioning, removal and metadata listing.
- src/machine-identity.mjs: machine-key enrollment request, participant-signed certificate validation and browser-compatible proof signing.
- scripts/gateway.mjs: identity enrollment and loopback gateway service launcher.

## Tests

Run with Node.js 24 (Node.js 22+ is required):

\`\`\`sh
npm test
npm run check
\`\`\`

## Provision credentials

The vault can be administered without entering provider keys into the browser:

```sh
npm run vault -- init ~/.config/paillasse-personal-gateway/credentials.vault
npm run vault -- set ~/.config/paillasse-personal-gateway/credentials.vault provider:openai
npm run vault -- list ~/.config/paillasse-personal-gateway/credentials.vault
```

The passphrase and provider credential are requested through hidden terminal input; they are not command-line arguments or environment variables. Store the vault in a dedicated private directory. The machine enrollment and service launcher are described below.


## Enroll and start the personal gateway

The gateway has its own machine-scoped ECDSA P-256 key. Its private key is stored in the encrypted vault. The participant identity must explicitly approve the machine before the gateway can prove ownership to the PWA.

1. Initialize the vault if needed, then create a machine-link request:

   ```sh
   npm run vault -- init ~/.config/paillasse-personal-gateway/credentials.vault
   npm run identity-request -- ~/.config/paillasse-personal-gateway/credentials.vault
   ```

2. Copy the JSON request printed by the terminal. In the pAIllasse PWA, open **Gateways**, paste the request and approve it with the participant identity. Copy the signed certificate JSON.
3. Save that certificate to a local file and import it into the gateway vault:

   ```sh
   npm run identity-accept -- ~/.config/paillasse-personal-gateway/credentials.vault ./gateway-machine-certificate.json
   ```

4. Copy `gateway.example.json` to a private configuration file and edit the exact PWA origin, provider model aliases, credential references and discovery relay list. The example binds to `127.0.0.1` only.
5. Start the service:

   ```sh
   npm run start -- ~/.config/paillasse-personal-gateway/credentials.vault ./gateway-config.json
   ```

The terminal displays a one-use pairing code. In the PWA **Gateways** panel, enter the endpoint and pairing code. The PWA verifies the signed machine proof and manifest before offering capabilities. Every capability must be explicitly authorized; model-backed capabilities also require an exact model selection.

The machine signing callback reads the private key from the unlocked encrypted vault for each proof. Locking the vault therefore prevents further machine proofs. The service uses a separate vault handle for provider credentials and automatically locks it after inactivity.

To expose a TURN capability, store the coturn REST shared secret in the vault and add a `turn` object to the config:

```sh
npm run vault -- set ~/.config/paillasse-personal-gateway/credentials.vault turn:shared-secret
```

```json
{
  "turn": {
    "urls": ["turns:turn.example.net:5349?transport=tcp"],
    "credentialRef": "turn:shared-secret",
    "ttlSeconds": 300
  }
}
```

The gateway mints an identity-scoped username and HMAC-SHA1 credential for coturn's REST authentication scheme. The shared secret remains in the encrypted vault; only short-lived ICE credentials are returned to the PWA. `peer-discovery` and `turn-relay` can be enabled independently.

The enrollment request expires after five minutes. The signed certificate is bound to the exact machine public key and request nonce; it cannot be replayed for another gateway machine.

## Security model

The PWA never receives provider credentials. It receives only a short-lived, origin-bound session token whose scopes are selected by the local administrator when issuing a pairing code. The token is held in browser memory and is not written to IndexedDB.

The vault is encrypted with AES-256-GCM. Its key is derived using scrypt from a passphrase supplied by the local administrator. The passphrase is not stored. The vault file is written atomically with restrictive POSIX permissions. The current implementation does not yet integrate macOS Keychain, Windows Credential Manager, Linux Secret Service or a TPM.

Loopback mode binds to 127.0.0.1 by default and rejects wildcard binds. It validates Host and Origin, refuses wildcard CORS and does not rely on cookies. LAN mode requires TLS, an explicit interface and exact allowed hosts. Browser Local Network Access permission is an additional browser control, not a substitute for gateway authentication.

Provider model aliases, upstream endpoints, upstream model names and credential references are configured server-side. The client cannot choose an upstream URL or provide a provider secret. Upstream redirects are rejected and provider error bodies are not forwarded.

## Runtime integration

createPersonalGateway composes the shared gateway request handler with the local session authority and provider adapters. The caller must provide:
- the stable machine-scoped gateway identity;
- an actual createIdentityProof callback backed by the non-exportable pAIllasse machine key;
- exact allowed PWA origins;
- the provider alias catalogue and endpoint mapping;
- a vault path and passphrase.

The machine proof signer is deliberately injected. Tests may use a test-only signer, but deployments must not. The runtime has no CLI, installer, admin UI, OS keychain integration or release packaging yet. Do not expose a LAN listener until TLS certificates, host policy, firewall rules and browser compatibility have been tested.

See docs/personal-gateway.md and docs/gateway-protocol.md for the architecture and threat model.


### Découverte et raccordement depuis la PWA

Le client appelle le point well-known, vérifie les métadonnées publiques, demande une preuve cryptographique fraîche et vérifie que celle-ci lie le nonce, l'endpoint, le gatewayId, le machineId et l'identité propriétaire. Ce n'est qu'après cette vérification qu'il consomme le code d'appairage. Il vérifie ensuite le manifeste signé avant de rendre les capacités éligibles.

Aucun grant n'est créé automatiquement. L'utilisateur doit autoriser chaque capacité annoncée, puis la route correspondante est enregistrée. Un nouvel appairage pour la même origine invalide les anciennes sessions de cette origine. La déconnexion révoque le jeton courant et marque la gateway déconnectée ; les grants historiques restent conservés mais ne permettent plus de dispatch tant que la connexion et le manifeste ne sont pas de nouveau valides.


## Optional document storage capability

A gateway can expose document storage without configuring any inference or network service. Add this optional section to the gateway configuration:

```json
{
  "documentStorage": {
    "directory": "./data/documents",
    "grants": [
      {
        "projectId": "project:lab",
        "resourceId": "main-document",
        "identityId": "participant:replace-with-real-id",
        "permissions": ["read", "write"]
      }
    ]
  }
}
```

The directory is resolved relative to the configuration file. Each grant is exact: no project, resource or identity wildcard is accepted. `store-object` requires `write`; `read-object` requires `read`. Stored objects are immutable and addressed by SHA-256. There is no delete operation. The gateway treats bytes as opaque; encrypt them in the PWA before upload if the gateway operator must not be able to read document contents.

The PWA exports `createGatewayDocumentStorage(router)`. Collaborative rooms expose `exportSnapshot()` and `applySnapshot()`, and `publishCollaborativeDocumentSnapshot` / `restoreCollaborativeDocumentSnapshot` publish or restore explicit Yjs snapshots through the selected storage route. The existing IndexedDB update journal remains the default; full remote-only persistence and automatic storage-reference management in project manifests are still being integrated.


### Remote-only project rooms

`openCollaborativeBlockDocumentRoom` can be opened with `persistLocally: false` and a `gatewayStorage` adapter. It then avoids reading or writing the local IndexedDB journal. Pass `remoteSnapshotRef` and `remoteSnapshotRequestId` to restore an existing immutable project revision before starting the peer mesh. Call `room.publishRemoteSnapshot({ revisionId, requestId })` to publish a new immutable revision. The returned reference must be stored by the project manifest owner. The default remains local persistence; this opt-in mode does not migrate or delete existing IndexedDB data.
