# Support and validation matrix

The extension requires the VS Code version declared in apps/extension/package.json, with the Node runtime required by the clients and node:sqlite. Development/release tools use Node 24+ and pinned Bun. Native desktop/workspace extension hosts are supported, including Remote SSH/WSL/containers; web/virtual/untrusted workspaces are excluded. Paths, SSH agents and SecretStorage belong to that host.

| Engine          | Implementation / fixture                           | Grid/record editing                                                  |
| --------------- | -------------------------------------------------- | -------------------------------------------------------------------- |
| SQLite          | Node SQLite; real file/WAL fixtures                | Keyed table batches; online backup/create                            |
| DuckDB          | Official Node API/native 1.5.6-r.2                 | Keyed table batches; finish open transactions first                  |
| PostgreSQL      | pg; PostgreSQL 17 image pinned by digest           | Keyed transactional tables                                           |
| MySQL           | mysql2; MySQL 8.4 image pinned by digest           | Verified permanent InnoDB only; temporary shadows rejected           |
| MariaDB         | mysql2 with MariaDB dialect; MariaDB 11.4 digest   | Transactional tables; temporary/nontransactional shadows rejected    |
| SQL Server      | tedious; SQL Server 2022 digest                    | Keyed transactional tables                                           |
| Oracle          | oracledb Thin; Oracle Free 23 digest               | Keyed table batches; CLOB/timestamp checks and nested savepoints     |
| ClickHouse      | Official HTTP client; 25.8 digest                  | Read-only grid; no atomic batch guarantee                            |
| MongoDB         | Official client; MongoDB 8.0 digest                | Reviewed optimistic single-document replacement                      |
| Redis           | Official client; Redis 8.2 digest                  | Reviewed atomic string/small-hash changes, preserving TTL            |
| libSQL          | Official HTTP client; authenticated libSQL 0.24.32 | Keyed batches; no nested grid batch                                  |
| Turso           | Official serverless client against libSQL fixture  | Same tested subset; newer hosted engine not certified                |
| Neon / Supabase | PostgreSQL presets, TLS-enabled local PG fixture   | PostgreSQL capabilities; live provider tests still account-dependent |

Image tags and digests are recorded in the Compose fixtures. Client versions and exact transitive resolution are in package manifests/bun.lock. Production installs verify bundled/downloaded worker hashes and native archive/file hashes. No npm, compiler or system Node installation is required by extension users.

Captured results support direct single-table column lists that include the entire primary key and a writable non-key column. Use a schema-qualified table on servers, for example `SELECT id, email FROM public.users`. SQLite verifies column origins. Avoid aliases, expressions and joins. At review, Datsumi reads each complete row by key and checks the visible originals. Omitted values are held in memory from review through commit for conflict detection. A projected review is limited to 8 MiB of originals. Table tabs are preferred for editing. Views, keyless rows, generated/shortened originals, ambiguous captures and unsafe storage engines remain protected. SQL-server **Disable grid editing** is not a server-wide read-only policy.

Datsumi targets Windows, macOS and Linux desktop/workspace extension hosts. Platform-independent transports, Windows/macOS path/launcher contracts and all eight official native payloads are audited by source/tests and `platform:check`; native execution evidence in this workspace is Linux x64. See [platform audit](platform-audit.md) for the distinction. The real rendered webview test covers Ctrl/Meta selection/copy, editor/menu/dropdown focus, the browser accessibility tree and high-contrast rendering on the available desktop. Additional machines and human assistive-technology feedback are follow-ups in [TODO.md](../TODO.md).

Real Oracle TCPS/mTLS wallets, integrated/Entra authentication, Redis Cluster/Sentinel, multi-hop SSH/MFA and hosted-provider token lifecycle are not certified by these fixtures. Do not promise these modes based only on protocol compatibility. Use the connection troubleshooting guide for supported alternatives.

## Query and export behavior

- Separate connections can run queries concurrently. Each connection serializes editor queries and result commits. Pending result edits block another query on that connection.
- Production connections prompt for detected SQL writes by default. Choose **Allow writes for this session** on an ordinary write to skip subsequent ordinary prompts. Unfiltered updates and deletes and destructive DDL still prompt. Detection is heuristic and cannot account for every dialect, trigger or function. Enforce access with database permissions.
- **Explain Query** uses a disposable session for SQL Server estimated XML plans and Oracle cached cursor lookup. These require a simple read-only query and sufficient server privileges. Oracle may have no cached plan. Session-local objects and uncommitted changes are unavailable in these sessions.
- SQL workers cache metadata for 30 seconds. Use **Refresh Connections** after external schema changes. PostgreSQL, MySQL and MariaDB can load one table on demand. Edit review, commit and export request fresh metadata.
- Table sorts append primary keys to break ties. PostgreSQL, MySQL, MariaDB and DuckDB can seek to the next page when ordered by a single integer primary key. Other sorts and jumps use offsets. Live changes and keyless tables can still affect page boundaries.
- Full-table exports reuse one metadata lookup. Idle PostgreSQL and DuckDB sessions open a snapshot transaction. MySQL and MariaDB request a consistent snapshot, which depends on isolation and storage engine support. Existing transactions retain their own isolation. SQLite iterates a single statement. Other adapters use paged reads without a new snapshot. For a strict point-in-time copy use a supported native export.
