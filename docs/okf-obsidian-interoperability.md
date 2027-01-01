# OKF and Obsidian interoperability

Status: implementation contract for the first browser-side vault bridge. The bridge handles OKF v0.3 Markdown concepts. It does not replace the native project model or the complete RO-Crate archive.

## Responsibilities

- OKF v0.3 is the editable knowledge-vault format.
- Obsidian remains a normal filesystem consumer of that vault.
- pAIllasse resources retain their stable identities and immutable revisions.
- RO-Crate describes complete resource collections. BagIt packages and checks their files.
- PROV-O describes provenance. The native event and CRDT logs remain authoritative for reconstruction.

The OKF specification defines a bundle as a directory of Markdown files with YAML frontmatter. A concept is a non-reserved Markdown file with a non-empty \`type\`. The root \`index.md\` may declare \`okf_version: "0.3"\`. A nested \`index.md\` and every \`log.md\` have no frontmatter. Dot-prefixed paths are outside the bundle. Unknown frontmatter keys and unknown concept types must remain acceptable.

## Stable identity

A synchronized concept carries these optional extension fields:

\`\`\`yaml
x-paillasse:
  project_id: "project-id"
  resource_id: "resource-id"
  revision_id: "revision-id"
\`\`\`

These fields are extensions, not OKF core fields. A generic OKF consumer can ignore them. pAIllasse uses them to reconnect a concept to its stable resource and last synchronized revision.

The bridge does not require users to rename notes to match resource identifiers. A path is a location, not an identity. A rename changes the path in the synchronization baseline, not the resource identity.

## Filesystem behavior

The File System Access API adapter requires the user to select a directory with read/write access. It never writes inside dot-prefixed directories and never removes files. Existing Obsidian settings, plugins, themes, and attachments therefore remain untouched.

Bundle export writes only the requested bundle paths. It refuses to overwrite an existing file unless the caller explicitly opts in. An overwrite uses a content digest check to avoid replacing a file that changed after inspection.

The first adapter exposes list, read, and write operations. It does not claim to watch filesystem changes continuously. A caller can rerun synchronization on demand or after a supported external change notification. The current project-room UI exports the main collaborative document, project-visible documents, project conversations, harness releases, and the project operation journal. Personal conversations are excluded by default. The user can opt in to include all of their personal conversations, including conversations unrelated to the selected project. Import and three-way sync are available as core APIs, but concrete adapters for writing each native project resource and a user-facing conflict-resolution panel remain to be integrated.

## Three-way synchronization

The synchronizer compares the current vault and project state with a persisted baseline:

- unchanged on both sides: retain the baseline;
- changed only in the vault: write to pAIllasse with the last known remote revision as compare-and-swap precondition;
- changed only in pAIllasse: write to the vault with the last observed local digest as compare-and-swap precondition;
- changed on both sides: report a conflict and write neither side;
- a missing local file: report it, but do not delete the remote resource;
- a missing remote resource: report it, but do not delete the local file;
- a new note without a pAIllasse identity: require explicit linking or import approval.

The synchronizer does not resolve conflicts by timestamp. It does not interpret absence as a deletion command. It does not overwrite unknown frontmatter fields because it transfers the original Markdown bytes.

Project adapters must enforce resource-level permissions and compare-and-swap revision checks. The browser bridge is not an authorization authority.

## Security and privacy

The caller must filter project resources before export. Personal conversations are not included in a project vault unless the owner explicitly authorizes their export. Gateway credentials, provider API keys, machine private keys, session tokens, and other secrets are never valid bundle metadata.

Importing a concept creates or links a documentary resource only after validation and authorization. Import never activates a harness or executes a computation.

## Current implementation boundary

The browser module provides:
- a project-room export action for the main collaborative document, project-visible documents, project conversations, harness releases, and the project operation journal;
- OKF concept and root-index generation;
- a YAML metadata scanner that preserves original Markdown;
- a File System Access API adapter selected by the user;
- a three-way synchronization planner;
- compare-and-swap application for non-conflicting pushes and pulls;
- a baseline result that the caller can persist;
- an IndexedDB cursor store with generation compare-and-swap;
- a project-resource exporter that excludes personal/private resources unless a separate authorization callback approves them;
- an explicit concept importer that assigns a stable resource ID and writes it into the extension frontmatter;
- explicit local-wins or remote-wins conflict resolution with compare-and-swap.

The scanner parses YAML 1.2 frontmatter with the `yaml` library and retains the original Markdown bytes. It is not itself a complete OKF conformance validator. CI generates a representative bundle and validates it with the upstream OKF v0.3 validator pinned to commit `dfef2d1572aba0f9a1b7d305f6cf02836b62cce1`. Production import of an arbitrary third-party vault must run the same independent validator before declaring the bundle conformant.
