# Changelog

## 0.4.0 — 2027-01-01

- Improve SQL paging, exports, concurrent queries, production safeguards, projected edits and plans.
- Refresh Marketplace SEO, Catppuccin visuals, and driver/agent reliability.

## 0.3.0 — 2026-12-29

- Add Explorer file opening, opt-in .env/Docker import and Open VSX publishing.
- Add Markdown/SQL INSERT/JSON row copy and opt-in read-only AI agent tools.
- Isolate agent queries in read-only SQLite workers and correct clipboard and Docker handling.

## 0.2.0 — 2026-12-29

- Document what to check when a query returns no rows (#10).
- Page down from the last result row with the Down Arrow key (#11).

## 0.1.4 — 2026-12-22

- Use verified TLS for MySQL 8 with caching_sha2_password. The driver now rejects unsafe key retrieval on unencrypted connections.
- Update mysql2 to 3.27.0 and the development dependency parse5 to 8.1.1 to address security advisories.
- Follow three new VS Code demos for sorting and filtering SQL results, reviewing an edit and tracing foreign keys.
- Find setup instructions for the SQLite sample, supported databases and query privacy directly in the extension listing.
- Keep optional native SSH accelerators out of universal extension builds.

## 0.1.1 — 2026-12-20

- Update database drivers and packaging dependencies to address security advisories.
- Choose whether to save local query history, run a query privately, and opt in separately to production history and error excerpts.
- Fix stale clipboard values and empty pages in filtered results. Speed up copying staged edits, make large copies cancellable, and reduce memory use during capture.
- Explore a sample SQLite database, group connections, save query collections and compare schemas.
- Add browse-only mode, JSON row import and PostgreSQL query plan visualization. Use database permissions for server-enforced read-only access.
- Support VS Code 1.104.0 and newer. Avoid activating Datsumi just because a JSON file opens.

## 0.0.3 — 2026-11-19

- Fix the Marketplace logo and screenshots by resolving README images from the extension directory in the monorepo.
- Check packaged README image links against the bundled assets before publishing.

## 0.0.2 — 2026-11-19

- Publish Datsumi on the regular Marketplace release channel and remove the Preview label.
- Keep the database features and connection settings from 0.0.1.

## 0.0.1 — 2026-11-15 (preview)

Initial public preview of Datsumi — Every database. One workspace.

- Connect to SQLite, DuckDB, PostgreSQL, MySQL, MariaDB, SQL Server, Oracle, ClickHouse, libSQL, Turso, MongoDB, and Redis. Neon and Supabase presets reuse PostgreSQL support.
- Write SQL with connection-aware completion, formatting, query plans, and native query editors.
- Browse results in the bottom panel with multiple tabs, sorting, pagination, record/JSON inspection, and clean spreadsheet copying.
- Review staged edits before committing supported database changes, with conflict detection and transactional batches where available.
- Explore declared table relationships and reopen queries from local history.
- Use secure credential storage, verified TLS, SSH tunnels, and configurable privacy/display settings.
- Navigate result grids and menus with the keyboard, with accessible cell semantics and high-contrast support.

Datsumi is free and MIT-licensed, with all features included and no Pro edition. Third-party components retain their own licenses.
