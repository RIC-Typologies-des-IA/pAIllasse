# pAIllasse Personal Gateway (prototype)

This package contains the first runnable building blocks for an optional personal gateway. It is not yet a packaged installer or a production-ready daemon.

## Current modules

- src/secret-vault.mjs: encrypted AES-256-GCM vault, scrypt key derivation, atomic writes, private file permissions, idle lock.
- src/local-server.mjs: exact-origin and exact-host HTTP boundary, loopback HTTP / LAN HTTPS enforcement, one-time pairing codes, scoped short-lived sessions, self-revocation.
- src/provider-adapter.mjs: server-side alias-to-provider resolution; injects credentials from the vault and rejects client-supplied secrets or upstream destinations.
- src/runtime.mjs: composes the vault, shared pAIllasse gateway protocol, local session authority and provider adapters.
- scripts/vault.mjs: terminal-only vault initialization, credential provisioning, removal and metadata listing.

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

The passphrase and provider credential are requested through hidden terminal input; they are not command-line arguments or environment variables. Store the vault in a dedicated private directory. The runtime still needs a local service launcher and an actual machine-identity proof signer before the full PWA pairing workflow can be started.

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
