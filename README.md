# Datsumi — Open-Source SQL & NoSQL Database Client for VS Code

Query PostgreSQL, MySQL, SQLite, DuckDB, SQL Server, MongoDB, and Redis right inside Visual Studio Code—without switching apps or hitting a paywall. Write SQL with schema-aware autocomplete, edit rows with a full SQL preview, and explore foreign keys with interactive ER diagrams.

[![Install for VS Code](https://img.shields.io/badge/Install_for_VS_Code-007ACC?style=for-the-badge&logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=philipp-manhart.datsumi)
[![Marketplace version](https://img.shields.io/visual-studio-marketplace/v/philipp-manhart.datsumi?style=flat-square&color=2C867A)](https://marketplace.visualstudio.com/items?itemName=philipp-manhart.datsumi)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/philipp-manhart.datsumi?style=flat-square&color=2C867A)](https://marketplace.visualstudio.com/items?itemName=philipp-manhart.datsumi)
[![License: MIT](https://img.shields.io/badge/license-MIT-22863a?style=flat-square)](https://github.com/Philipp-Manhart/datsumi/blob/main/LICENSE)

[Download VSIX](https://github.com/Philipp-Manhart/datsumi/releases/latest) · [Supported databases](#supported-databases) · [Connection guide](docs/connection-troubleshooting.md) · [Contribute](#develop-datsumi)

> **100% free and MIT-licensed.** Unlimited connections, no Pro paywall, no account required, and zero telemetry.

![Run a SQL CTE query, sort columns, and filter results inside VS Code with Datsumi](apps/extension/media/demo.gif)

## Why Datsumi?

- **12 SQL & NoSQL engines in one workspace** — Connect to PostgreSQL (including Neon and Supabase), MySQL, MariaDB, SQLite, DuckDB, Microsoft SQL Server, Oracle, ClickHouse, libSQL/Turso, MongoDB, and Redis.
- **Instant local files & auto-detection** — Right-click `.sqlite`, `.db`, `.duckdb`, `.parquet`, or `.csv` files in the Explorer to open them immediately, or prefill local connections from `.env` files and Docker containers.
- **Native VS Code experience** — Built around VS Code's own SQL editor, color themes, fonts, and bottom results panel so everything stays fast and familiar.
- **Safe visual table editing** — Edit cells inline, review the exact generated `UPDATE` SQL before committing, or discard your draft with a single click.
- **Interactive ER diagrams & schema diff** — Trace foreign-key relationships visually and compare schemas side by side across environments.
- **Privacy-first by default** — Credentials stay in memory or VS Code SecretStorage, Production connections guard against accidental writes, and no telemetry is ever collected.

## Supported databases

| Category                 | Engines & formats                                                    |
| ------------------------ | -------------------------------------------------------------------- |
| Local files & analytics  | SQLite, DuckDB, local CSV & Parquet files                            |
| SQL servers & warehouses | PostgreSQL, MySQL, MariaDB, Microsoft SQL Server, Oracle, ClickHouse |
| Cloud & remote SQLite    | libSQL, Turso (plus PostgreSQL presets for Neon & Supabase)          |
| Documents & key-value    | MongoDB, Redis                                                       |

See the [support matrix](docs/support-matrix.md) for per-driver capabilities and authentication options. DuckDB downloads its verified native binary on first use.

## Write SQL, inspect plans, and compare results

Press **Ctrl+Enter** (**Cmd+Enter** on macOS) to run queries directly from any `.sql` file with table and column autocomplete from your active connection. Format SQL, inspect `EXPLAIN` query plans (including SQL Server estimated XML and available Oracle cached plans), and run queries concurrently across different connections.

Filter captured rows instantaneously, open the JSON inspector for nested payloads, or pin result tabs to compare runs side by side. Press **Ctrl/Cmd+A** then **Ctrl/Cmd+C** to copy all captured pages as clean TSV (add **Shift** to include column headers), or export directly as **Markdown**, **SQL INSERT**, or **JSON** from the grid menu. Use **Down Arrow** on the last row to jump smoothly to the next page.

[View full-resolution SQL editor & results screenshot](apps/extension/media/query-results.png)

## Edit table data with full SQL review

Double-click any cell in a keyed table to stage an edit, then click **Review SQL** to inspect the exact generated statement, original values, and row identifiers before you click **Commit changes**. You can also import CSV or flat JSON arrays into editable tables, or discard drafts without touching the database.

![Edit a table row inline and review the generated SQL UPDATE statement before committing](apps/extension/media/review-edits.gif)

[View full-resolution SQL review screenshot](apps/extension/media/review-changes.png) · [Editable tables & driver details](docs/support-matrix.md)

_Views, keyless tables, and ClickHouse grids remain read-only. MongoDB and Redis edits use dedicated review steps._

## Visualize foreign keys with interactive ER diagrams

Open **View Relationships** on any connection or table to map out how your schema connects. Search for tables, focus on direct foreign-key neighbors, and jump straight into a table's rows from the diagram. Need to check drift between staging and production? Run **Compare Database Schemas** to diff columns and keys across two connections.

![Explore table foreign keys in an interactive VS Code ER diagram](apps/extension/media/relationships.gif)

[View full-resolution ER diagram screenshot](apps/extension/media/relationships.png)

## Get started in under a minute

Want to try Datsumi without setting up a database?

1. [Install Datsumi from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=philipp-manhart.datsumi) and open a trusted workspace in desktop VS Code 1.104 or later.
2. Open the Command Palette and run **Datsumi: Explore a Sample Database**. Datsumi creates a local SQLite database and opens a starter query.
3. Press **Ctrl+Enter** (**Cmd+Enter** on macOS) to run it, then sort, filter, or pin the results tab.

Ready to connect your own data?

- **Local files:** right-click any `.sqlite`, `.db`, `.duckdb`, `.parquet`, or `.csv` file in the Explorer and choose **Open in Datsumi** (or **Open With… → Datsumi Database Explorer**).
- **`.env` or Docker:** click **+ → Add Database Connection** in the Datsumi sidebar and choose **Import from .env** or **Detect Docker** (nothing is scanned in the background).
- **Connection URL or manual setup:** paste a database URL or fill in host details directly. Need help? Check the [connection troubleshooting guide](docs/connection-troubleshooting.md).

## Security, privacy & AI assistant tools

- **Flexible credential storage:** keep passwords in session memory or store them in VS Code SecretStorage. SSH tunnels support key/agent auth and host-key verification.
- **Controlled query history:** local query history is optional, bounded, and easy to skip per query with **Run Query Without History**. Under Remote SSH, WSL, or Dev Containers, local state stays on the extension host.
- **Production write guards:** connections tagged **Production** prompt before running detected SQL writes, and always prompt on destructive DDL or unfiltered `UPDATE`/`DELETE` statements. **Browse-Only Mode** locks a connection to read-only inside Datsumi.
- **Opt-in AI assistant tools:** enable `datsumi.agent.enabled` in User Settings to expose read-only schema, query, and query-plan tools to VS Code AI assistants. Every request runs in an isolated read-only worker with explicit user approval, opaque connection IDs, and Production blocked by default.

[Privacy policy](PRIVACY.md) · [Settings reference](docs/settings.md) · [Security reporting](SECURITY.md)

## Develop Datsumi

Requires Node.js 24+ and the Bun version specified in `package.json`.

```sh
bun install --frozen-lockfile
bun run check
bun run --cwd apps/extension build
```

Open this repository in VS Code and launch **Debug Datsumi Extension** (`F5`). See [CONTRIBUTING.md](CONTRIBUTING.md) for workspace architecture, sample databases, tests, and the driver adapter contract. [PUBLISHING.md](PUBLISHING.md) covers local validation and releases; [TODO.md](TODO.md) tracks follow-up items.

## Community & roadmap

[Ask a question](https://github.com/Philipp-Manhart/datsumi/discussions) · [Good first issues](https://github.com/Philipp-Manhart/datsumi/issues?q=is%3Aopen+label%3A%22good+first+issue%22) · [Roadmap](docs/roadmap.md)
