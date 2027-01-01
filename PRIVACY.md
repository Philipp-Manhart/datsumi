# Privacy and network behavior

Datsumi does not send application usage analytics or query contents to a Datsumi backend. There is no Datsumi account or cloud sync service. VS Code itself, installed extensions, database servers, OS credential services and third-party download hosts have their own behavior and policies.

## AI assistants and connection discovery

Agent tools are off by default. Enabling them in User Settings lets VS Code assistants list eligible connection IDs in trusted workspaces. Datsumi omits profile names, hosts, endpoints and file paths from this list. Each schema, query or plan request needs separate approval. Inspect the target database and full operation before allowing it. Production labels block access unless you explicitly enable production access. Unlabeled databases have no such protection.

Your AI provider may receive schema details, query results and sensitive values in them. Its own retention policies apply. Each operation opens a separate read-only worker with a ten-second timeout (and enforces read-only transactions or read-only inspection grammars across supported SQL and NoSQL engines). Datsumi caps tool responses at 64,000 bytes and returns at most 50 rows by default (configurable up to 200). In-memory local databases are unavailable to agent tools.

Connection import runs only when requested. The selected environment file can contain secrets. Datsumi fills the connection form locally and applies your chosen credential storage option when saving. Docker discovery asks the configured Docker CLI for running containers. Review the host, port and TLS settings before connecting.

## What is stored

- Connection profiles: non-secret destination/settings in VS Code workspace extension storage.
- Passwords/tokens: session memory, or VS Code SecretStorage when **Save securely** is selected. Storage failures do not fall back to plaintext. Duplicated profiles do not inherit secrets. Destination edits require explicitly entered credentials.
- SSH trust: approved host-key fingerprints in extension storage. Private keys are read from the extension host or agent; key contents/passphrases are not saved by Datsumi.
- Query history contains unencrypted query text, labels, timing and counts. On first use, choose whether to save it. Dismissing the prompt runs that query without recording it. Existing preferences continue to apply. Server error excerpts are excluded unless enabled in User Settings. The default limits are 30 days, 200 recent queries and 5 MiB. Favorites count toward age and size limits. Production history requires a user opt-in and confirmation. **Run Query Without History** skips this log only. Database logs, editor recovery and in-memory result tabs may still contain the query.
- **Clear Query History** removes history entries. Explicitly saved query collections are separate, unencrypted workspace data, capped at 5 MiB. Use **Delete Saved Query** to remove individual entries. The sample SQLite file lives in extension storage on the extension host. Removing the connection leaves the file in place.
- Pending results/edits: memory only by default. Optional table-draft recovery stores unencrypted originals/changed values locally, at most ten 1 MiB drafts, with a seven-day default expiry. It is off by default and can only be enabled in User Settings. Restoring never executes writes. **Clear Saved Edit Drafts** removes persisted drafts; disabling recovery clears them. A saved draft file is also unencrypted.
- View preferences: column sizes/order/visibility, paging/filtering and diagram positions, stored locally.
- Clipboard/exports/backups: only when invoked. These may contain sensitive data; the OS clipboard or other applications may retain it. New export/backup/draft files use private POSIX permissions; Windows uses the destination's ACL inheritance. Exact TSV copying preserves formula-like values. Optional spreadsheet-safe CSV export changes those text values explicitly.

Local means the extension host: Remote SSH, WSL or a container may store data and run database clients on that remote system. VS Code storage/SecretStorage protection depends on that host and backend.

## Network requests

Connections send credentials and requested queries to the chosen database or SSH endpoint. Verified TLS is the default for supported secure transports. Explicit plaintext URLs/TLS-disabled connections are unencrypted. Database commands can trigger server-side network/file access under database permissions.

JavaScript workers are included in the VSIX and installed offline by default. An optional User-only driver download URL must match the extension-owned checksums. DuckDB native support downloads a pinned archive from the npm registry, verifies it and installs it locally; npm is not required. Installers do not send query data. Development test/release commands may download pinned tools, database images and native artifacts from their upstream hosts; they use generated fixture credentials.

Redacted diagnostics include product/runtime/engine/platform and transport categories, not raw server errors, credentials, destination hostnames, queries or database values. Review any additional logs or screenshots yourself before sharing them.
