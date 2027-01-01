<img src="resources/datsumi.png" width="64" height="64" alt="Datsumi">

# Run SQL and explore databases in VS Code

Open a SQLite file or connect to PostgreSQL, MySQL and nine other databases. Run a query with **Ctrl+Enter** (**Cmd+Enter** on macOS), compare result tabs and review the SQL behind a grid edit before you commit it.

[Source code](https://github.com/Philipp-Manhart/datsumi) · [Connection guide](https://github.com/Philipp-Manhart/datsumi/blob/main/docs/connection-troubleshooting.md) · [Report a bug](https://github.com/Philipp-Manhart/datsumi/issues)

**100% free & MIT-licensed — no connection limits, no Pro paywall, no account, and zero telemetry.** Unlimited connections, visual table editing with SQL review, built-in ER diagrams, and 12 SQL & NoSQL engines included out of the box.

![Sort customer revenue and filter the SQL results by region in VS Code](media/demo.gif)

## Try a SQLite database in under a minute

1. Open a trusted workspace in desktop VS Code 1.104 or later.
2. Run **Datsumi: Explore a Sample Database** from the Command Palette. Datsumi creates a local SQLite file and opens a query that joins customers and orders.
3. Press **Ctrl+Enter** or **Cmd+Enter**. Sort by revenue, search for a region, then pin the result to compare it with your next query.

To use your own data:

- **Local files:** right-click any `.sqlite`, `.db`, `.duckdb`, `.parquet` or `.csv` file in the Explorer and choose **Open in Datsumi** (or **Open With… → Datsumi Database Explorer**).
- **`.env` or Docker:** open **Datsumi → + → Add Database Connection** and choose **Import from .env** or **Detect Docker** to prefill a local database without scanning files in the background.
- **Manual setup:** enter server details or paste a connection URL directly. [Troubleshoot a connection](https://github.com/Philipp-Manhart/datsumi/blob/main/docs/connection-troubleshooting.md).

## Supported databases

| What you work with         | Database engines                                                     |
| -------------------------- | -------------------------------------------------------------------- |
| Local files and analytics  | SQLite, DuckDB                                                       |
| SQL servers and warehouses | PostgreSQL, MySQL, MariaDB, Microsoft SQL Server, Oracle, ClickHouse |
| Remote SQLite              | libSQL, Turso                                                        |
| Documents and keys         | MongoDB, Redis                                                       |

Neon and Supabase use PostgreSQL connection presets. Check [driver capabilities and authentication options](https://github.com/Philipp-Manhart/datsumi/blob/main/docs/support-matrix.md) for your deployment. DuckDB downloads a verified native package on first use.

## Write SQL and compare query results

Get table and column suggestions from the active connection, format SQL and inspect query plans, including SQL Server estimated XML and available Oracle cached plans. Run queries on different connections concurrently. Search captured rows, open the JSON inspector or compare two result tabs. In the grid, **Ctrl/Cmd+A** then **Ctrl/Cmd+C** copies all captured pages as TSV (use **Ctrl/Cmd+Shift+A** to include headers), or copy results directly as **Markdown**, **SQL INSERT**, or **JSON rows** from the grid menu.

Press **Down Arrow** on the last row to move to the first cell of the next page when **Next** is available. **Shift+Down Arrow** extends the selection within the current page.

[See the SQL editor and results grid](media/query-results.png)

## Edit table rows and review the SQL

Change a customer name, then choose **Review SQL** to inspect the generated update. Check the original values and the row identifier before you choose **Commit changes**. You can discard the draft without changing the database.

![Edit a customer name and inspect the generated SQL UPDATE before committing](media/review-edits.gif)

[Open the SQL review screenshot](media/review-changes.png) · [Read about editable tables and driver limits](https://github.com/Philipp-Manhart/datsumi/blob/main/docs/support-matrix.md)

Import CSV or a JSON array of flat objects into an editable table. Views, keyless tables and ClickHouse grids stay read-only. MongoDB and Redis use separate review steps.

## Explore foreign keys with a schema diagram

Choose **View Relationships** to see how tables connect. Search for a table, focus on its neighbors and open the rows behind a relationship. Use **Compare Database Schemas** to see column and key differences across two connections.

![Find the customers table in a VS Code entity relationship diagram and follow the foreign key to orders](media/relationships.gif)

[View the full schema diagram](media/relationships.png)

## Credentials and query privacy

- Keep credentials in memory or save them with VS Code SecretStorage. SSH tunnels support key or agent authentication and host-key verification.
- Choose whether to save local, unencrypted query history. **Run Query Without History** skips a single entry. Saved collections are separate. With Remote SSH, WSL or containers, local data lives on the extension host.
- Connections labeled **Production** prompt for detected SQL writes by default. A session unlock still prompts for destructive DDL and unfiltered updates or deletes.
- **Browse-Only Mode** blocks queries and edits in Datsumi. Use a read-only database account to enforce permissions on the server.
- **Optional SQLite tools for AI assistants.** Turn on `datsumi.agent.enabled` in User Settings to share opaque connection IDs. Review the file path and approve each schema request, query or query plan. Each request uses a separate read-only SQLite connection. Production is blocked by default. Results may be sent to your AI provider.

[Privacy and network behavior](https://github.com/Philipp-Manhart/datsumi/blob/main/PRIVACY.md) · [Settings](https://github.com/Philipp-Manhart/datsumi/blob/main/docs/settings.md) · [Security reporting](https://github.com/Philipp-Manhart/datsumi/blob/main/SECURITY.md)

[Ask a question](https://github.com/Philipp-Manhart/datsumi/discussions) · [Contribute to Datsumi](https://github.com/Philipp-Manhart/datsumi/blob/main/CONTRIBUTING.md)
