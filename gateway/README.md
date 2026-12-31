# pAIllasse Personal Gateway (prototype)

This package contains the first runnable building blocks for an optional personal gateway. It is not yet a packaged installer or a production-ready daemon.

## Current modules

- src/secret-vault.mjs: encrypted AES-256-GCM vault, scrypt key derivation, atomic writes, private file permissions, idle lock.
- src/local-server.mjs: exact-origin and exact-host HTTP boundary, loopback HTTP / LAN HTTPS enforcement, one-time pairing codes, scoped short-lived sessions, self-revocation.
- src/provider-adapter.mjs: server-side alias-to-provider resolution; injects credentials from the vault and rejects client-supplied secrets or upstream destinations.
- src/runtime.mjs: composes the vault, shared pAIllasse gateway protocol, local session authority and provider adapters.

## Tests

Run with Node.js 24 (Node.js 22+ is required):

\`\`\`sh
npm test
npm run check
\`\`\`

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
