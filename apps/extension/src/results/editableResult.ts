import type {
  CellValue,
  QueryResult,
  RowChange,
  TableInfo,
  TablePage,
  TablePageRequest,
} from "@datsumi/core";

import { sqlContext, tokenize } from "../sql/completion";
type Table = Extract<QueryResult, { kind: "table" }>;
export function editableResult(
  query: string,
  result: QueryResult,
  schema: readonly TableInfo[],
): { info?: TableInfo; reason: string } {
  if (result.kind !== "table") return { reason: "This result has no editable rows." };
  const words = tokenize(query)
    .filter((token) => token.kind === "word")
    .map((token) => token.value.toUpperCase());
  if (
    words[0] !== "SELECT" ||
    words.filter((word) => word === "SELECT").length !== 1 ||
    words.some((word) =>
      ["JOIN", "DISTINCT", "GROUP", "UNION", "EXCEPT", "INTERSECT"].includes(word),
    )
  )
    return {
      reason:
        "Editing requires a direct SELECT from one table. Joins, aggregates and computed results are read-only.",
    };
  const metadata = result.columnMetadata;
  const tokens = tokenize(query).filter((token) => token.kind !== "comment");
  if (
    tokens.some(
      (token, index) =>
        token.kind === "symbol" && token.value === ";" && index !== tokens.length - 1,
    )
  )
    return { reason: "Run one SELECT statement to edit its captured rows." };
  const last = tokens.at(-1);
  const sources = sqlContext(query, last?.value === ";" ? last.start : query.length).tables;
  // Without origin metadata accept only a literal list of unaliased column identifiers.
  const from = tokens.findIndex((t) => t.kind === "word" && t.value.toUpperCase() === "FROM");
  const projection = tokens.slice(1, from);
  const directColumns =
    from > 1 &&
    projection.length === result.columns.length * 2 - 1 &&
    projection.every((token, i) =>
      i % 2 === 1
        ? token.kind === "symbol" && token.value === ","
        : (token.kind === "word" || token.kind === "identifier") &&
          token.value === result.columns[i / 2],
    );
  const start = from + 1;
  const star =
    tokens[1]?.kind === "symbol" &&
    tokens[1].value === "*" &&
    tokens[2]?.kind === "word" &&
    tokens[2].value.toUpperCase() === "FROM";
  let afterSource = start;
  while (tokens[afterSource]?.kind === "word" || tokens[afterSource]?.kind === "identifier") {
    afterSource++;
    if (tokens[afterSource]?.value !== ".") break;
    afterSource++;
  }
  const directSource =
    ["word", "identifier"].includes(tokens[start]?.kind ?? "") &&
    tokens[afterSource]?.value !== "(";
  const qualifiedSource =
    afterSource === start + 3 &&
    tokens[start + 1]?.value === "." &&
    tokens[start + 1]?.kind === "symbol";
  const serverTables = schema.filter(
    (info) =>
      info.driverId &&
      info.driverId !== "sqlite" &&
      (info.name === sources[0] || info.name.split(".").at(-1) === sources[0]),
  );
  if (serverTables.length && !qualifiedSource)
    return {
      reason:
        "Use a schema-qualified table (for example SELECT * FROM main.customers) or open the table tab. Unqualified results cannot prove their edit target.",
    };
  const eligible = (info: TableInfo) => {
    const keys = info.columns.filter((c) => c.primaryKey);
    return (
      keys.length > 0 &&
      keys.every((c) => result.columns.includes(c.name)) &&
      new Set(result.columns).size === result.columns.length &&
      result.columns.every((name) => info.columns.some((c) => c.name === name)) &&
      (result.columns.length === info.columns.length ||
        (directColumns &&
          info.columns.some(
            (c) => !c.primaryKey && !c.generated && result.columns.includes(c.name),
          )))
    );
  };
  if (
    (star || directColumns) &&
    directSource &&
    qualifiedSource &&
    sources.length === 1 &&
    serverTables.length === 1
  ) {
    const info = serverTables[0]!;
    if (
      info.editable &&
      info.kind === "table" &&
      info.schema === tokens[start]?.value &&
      info.name === sources[0] &&
      (!tokens[afterSource] ||
        tokens[afterSource]?.kind === "word" ||
        tokens[afterSource]?.kind === "identifier" ||
        tokens[afterSource]?.value === ";") &&
      !tokens
        .slice(afterSource)
        .some((t) => t.scope === 0 && t.kind === "symbol" && t.value === ",") &&
      eligible(info)
    )
      return {
        info,
        reason: "Double-click a cell to stage an edit. Review and confirm before committing.",
      };
  }
  const table = schema.find(
    (info) =>
      info.kind === "table" &&
      metadata?.every((column) => column.table === info.name && column.database === "main"),
  );
  if (sources.length !== 1 || sources[0]?.toLowerCase() !== table?.name.toLowerCase())
    return { reason: "Editing requires a direct SELECT from one base table." };
  if (!table?.editable) return { reason: "Editing requires a writable table with a primary key." };
  if (
    !metadata ||
    metadata.length !== result.columns.length ||
    !eligible(table) ||
    metadata.some(
      (column, i) => column.sourceColumn !== column.name || column.name !== result.columns[i],
    )
  )
    return {
      reason: "Include the full primary key and unaliased base columns to edit this result.",
    };
  return {
    info: table,
    reason: "Double-click a cell to stage an edit. Review and confirm before committing.",
  };
}
export function rowIdentity(info: TableInfo, row: Readonly<Record<string, CellValue>>): string {
  return JSON.stringify(
    info.columns.filter((column) => column.primaryKey > 0).map((column) => row[column.name]),
  );
}
export async function refreshedChanges(
  info: TableInfo,
  changes: readonly RowChange[],
  execute: (text: string, parameters: Record<string, unknown>) => Promise<QueryResult>,
  browse?: (request: TablePageRequest) => Promise<TablePage>,
): Promise<(readonly CellValue[] | undefined)[]> {
  if (info.driverId && info.driverId !== "sqlite") {
    if (!browse) throw new Error("A table reader is required to refresh this database.");
    return Promise.all(
      changes.map(async (change) => {
        const values = { ...change.original, ...change.values };
        const page = await browse({
          resourceId: info.resourceId,
          offset: 0,
          limit: 2,
          filters: info.columns
            .filter((column) => column.primaryKey > 0)
            .map((column) => ({ column: column.name, operator: "=", value: values[column.name]! })),
        });
        if (page.hasMore || page.result.truncated || page.result.rows.length > 1)
          throw new Error("Updated row could not be uniquely refreshed.");
        const row = page.result.rows[0];
        return row
          ? info.columns.map((column) => row[page.result.columns.indexOf(column.name)] ?? null)
          : undefined;
      }),
    );
  }
  const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
  const keys = info.columns.filter((column) => column.primaryKey > 0);
  return Promise.all(
    changes.map(async (change) => {
      const values = { ...change.original, ...change.values };
      const parameters = Object.fromEntries(
        keys.map((column, index) => [`key${index}`, values[column.name]]),
      );
      const result = await execute(
        `SELECT ${info.columns.map((column) => quote(column.name)).join(", ")} FROM ${quote(info.name)} WHERE ${keys.map((column, index) => `${quote(column.name)} IS $key${index}`).join(" AND ")} LIMIT 1`,
        parameters,
      );
      return result.kind === "table" ? result.rows[0] : undefined;
    }),
  );
}
export function updateSnapshot(
  table: Table,
  info: TableInfo,
  changes: readonly RowChange[],
  refreshed: readonly (readonly CellValue[] | undefined)[],
): Table {
  const lookup = new Map(
    changes.map((change, index) => [rowIdentity(info, change.original ?? {}), refreshed[index]]),
  );
  return {
    ...table,
    rows: table.rows.flatMap((row) => {
      const original = Object.fromEntries(
        table.columns.map((name, index) => [name, row[index] ?? null]),
      );
      const key = rowIdentity(info, original);
      if (!lookup.has(key)) return [row];
      const replacement = lookup.get(key);
      return replacement
        ? [
            table.columns.map(
              (name) =>
                replacement[info.columns.findIndex((column) => column.name === name)] ?? null,
            ),
          ]
        : [];
    }),
  };
}

// Omitted columns never enter the webview. Keep the complete baseline from review until commit.
export async function reviewProjection(
  info: TableInfo,
  columns: readonly string[],
  changes: readonly RowChange[],
  browse: (request: TablePageRequest) => Promise<TablePage>,
): Promise<readonly RowChange[]> {
  if (columns.length === info.columns.length) return changes;
  const reviewed: RowChange[] = [];
  let bytes = 0;
  const keys = info.columns.filter((c) => c.primaryKey);
  for (const change of changes) {
    const original = change.original;
    if (
      !original ||
      !keys.length ||
      keys.some((c) => original[c.name] == null) ||
      Object.keys(change.values).some((name) => !columns.includes(name))
    )
      throw new Error("Projected edits require complete keys and visible columns.");
    // Read sequentially to bound the number of outstanding driver requests.
    // oxlint-disable-next-line no-await-in-loop
    const page = await browse({
      resourceId: info.resourceId,
      offset: 0,
      limit: 2,
      filters: keys.map((c) => ({ column: c.name, operator: "=", value: original[c.name]! })),
    });
    const row = page.result.rows[0];
    if (
      !row ||
      page.hasMore ||
      page.result.truncated ||
      page.result.rows.length !== 1 ||
      page.result.columns.length !== info.columns.length ||
      !info.columns.every((c) => page.result.columns.includes(c.name))
    )
      throw new Error("Cannot verify the complete row. Run the SELECT again.");
    const full = Object.fromEntries(page.result.columns.map((name, i) => [name, row[i]!]));
    if (
      columns.some((name) => JSON.stringify(original[name]) !== JSON.stringify(full[name])) ||
      Object.values(full).some(
        (v) => v === undefined || (v && typeof v === "object" && v.type !== "integer"),
      )
    )
      throw new Error(
        "Row changed or contains shortened or unsupported data. Run the SELECT again.",
      );
    bytes += Buffer.byteLength(JSON.stringify(full));
    if (bytes > 8 * 1024 * 1024)
      throw new Error("Projected edit review exceeds 8 MiB. Review fewer rows.");
    reviewed.push({
      ...change,
      original: full,
    });
  }
  return reviewed;
}
