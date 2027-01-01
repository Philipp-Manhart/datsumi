# Product review — SQLite developer workflow

Initial review: 2026-10-25. Updated implementation status: 2026-10-27. These are product recommendations, not claims of measured usage or commitments to add every feature.

## Direction

The extension now covers the core loop: open a database, inspect its structure and relationships, browse/filter data, write SQL with completion/formatting, retain results, stage changes, and move data through CSV/JSON. Further work should make this loop dependable before adding dashboards, AI tools, broad administration, or many database engines.

Version 0.0.7 addresses concrete usability gaps: compact query results without repeated titles/SQL, direct cell editing in eligible captures, reviewed/confirmed commits, responsive schema packing, SQL-specific editor settings, and native typing tests. The completion tests exercise the actual suggestion widget, including keyword priority after FROM. The formatter test reproduces an inherited non-SQL formatter.

## Implemented in 0.0.10

SQL JOIN assistance, hover/definition navigation and error diagnostics; richer query history and favorites; lossless JSON inspection and native diff staging; transaction/environment visibility; saved view preferences and SQL-file bindings; staged-edit undo/redo/revert; row/result comparisons; quick navigation and URL import; MongoDB and Redis browsing with reviewed optimistic updates. See the root README for exact behavior, test commands and engine limitations. The research behind this scope is in [the UX review](ux-research-2026-10.md).

Native tests validate formatter/provider behavior and real connection workflows. Focus-dependent automatic suggestion-widget tests are explicitly skipped on headless desktops; provider tests do not establish popup behavior on every compositor.

## Status update for 0.3.0

SQL table draft recovery is available through the user setting `datsumi.drafts.recoveryEnabled`. It defaults to off, stores drafts locally without encryption and requires review before applying changes. SQLite database creation and online backup are also available. See the [settings](settings.md) and [support matrix](support-matrix.md).

## Remaining opportunities

1. **Editing projected SQL results safely.** Direct keyed projections now support reviewed updates with full-row conflict checks. Keep joins, aggregates and ambiguous origins read-only.
2. **Deeper SQL semantics and plans.** Basic hover, schema definitions, FK JOIN suggestions and error locations now exist. SQL Server estimated plans and Oracle cached plans use isolated inspection. Better CTE/subquery semantics and real server DDL retrieval remain opportunities.
3. **Large datasets and external changes.** Sequential single-integer-key paging is available on selected engines. Composite-key seeking and better feedback about outside writes would help. Preserve the difference between a captured query result and live database-wide operations.
4. **Broader NoSQL workflows only on demand.** MongoDB insert/delete and transactions, Redis collections editing/Cluster, and provider-specific authentication need dedicated tests and UI. Initial support deliberately covers browsing and reviewed updates.

## Deliberate limits to keep

- Use native `.sql` files, VS Code search, Git, and editor commands instead of building another project/file system.
- Keep diagrams for exploration. A drag-and-drop schema designer is a separate, much larger feature.
- Keep imports staged and bounded. Reliable CSV mapping and rollback matter more than many file formats.
- Keep edits restricted by primary keys and optimistic conflict checks. Avoid silently treating arbitrary query results as writable tables.
- Keep the supported engines dependable before adding more; choose future engines from actual project needs.
- Defer dashboards, workflow automation, team/cloud synchronization, role administration, and a separate AI chat interface.

See the [roadmap](roadmap.md) for current priorities.
