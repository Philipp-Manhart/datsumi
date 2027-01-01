import type { CellValue, TableInfo } from "./index";

/** Clipboard values contain data only, never display labels or shortened previews. */
export function clipboardValue(value: CellValue): string {
  if (value === null) return "";
  if (typeof value !== "object") return String(value);
  if (value.type === "blob") {
    if (value.hex.length !== value.bytes * 2)
      throw new Error(
        "The selection contains a shortened binary value. Copy the full value instead.",
      );
    return value.hex;
  }
  if (value.type === "text" && value.value.length !== value.length)
    throw new Error("The selection contains shortened text. Copy the full value instead.");
  return value.value;
}

/** Excel-compatible tab-separated text. Embedded delimiters use doubled-quote escaping. */
export function clipboardTsv(
  columns: readonly string[],
  rows: readonly (readonly CellValue[])[],
  headers = false,
): string {
  const escape = (value: string) =>
    /[\t\r\n"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  return [
    ...(headers ? [columns.map(escape).join("\t")] : []),
    ...rows.map((row) => row.map((value) => escape(clipboardValue(value))).join("\t")),
  ].join("\r\n");
}

/** CSV-only opt-in. Exact clipboard transfer never calls this transformation. */
export function spreadsheetText(value: string, safe: boolean): string {
  return safe && /^\s*[=+\-@]/u.test(value) ? "'" + value : value;
}

/** GitHub-Flavored Markdown table for PR comments, issues and docs. */
export function clipboardMarkdown(
  columns: readonly string[],
  rows: readonly (readonly CellValue[])[],
): string {
  const escapeCell = (text: string) =>
    text.replaceAll("|", "\\|").replaceAll("\r\n", "<br>").replaceAll("\n", "<br>");
  const formatCell = (value: CellValue) =>
    value === null ? "NULL" : escapeCell(clipboardValue(value));
  const header = `| ${columns.map(escapeCell).join(" | ")} |`;
  const divider = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${row.map(formatCell).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

export function uniqueColumnNames(columns: readonly string[]): string[] {
  const used = new Set<string>();
  const reserved = new Set(columns);
  const next = new Map<string, number>();
  return columns.map((name) => {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    let n = next.get(name) ?? 2;
    while (reserved.has(name + "_" + n)) n++;
    next.set(name, n + 1);
    return name + "_" + n;
  });
}

/** Generate SQL for the source engine. Reject values that cannot be represented safely. */
export function clipboardSqlInserts(
  table: string | Pick<TableInfo, "name" | "schema"> | undefined,
  columns: readonly string[],
  rows: readonly (readonly CellValue[])[],
  driver = "sqlite",
): string {
  const mysql = driver === "mysql" || driver === "mariadb";
  const sqlServer = driver === "mssql";
  const postgres = driver === "postgres";
  if (
    ![
      "sqlite",
      "turso",
      "libsql",
      "duckdb",
      "postgres",
      "mysql",
      "mariadb",
      "mssql",
      "oracle",
      "clickhouse",
    ].includes(driver)
  )
    throw new Error("SQL INSERT requires a SQL connection.");
  if (new Set(columns).size !== columns.length)
    throw new Error("Give duplicate columns unique aliases before copying SQL.");
  function identifier(name: string) {
    if (!name || name.includes("\0")) throw new Error("Invalid SQL identifier.");
    if (sqlServer) return "[" + name.replaceAll("]", "]]") + "]";
    const quote = mysql || driver === "clickhouse" ? "`" : '"';
    return quote + name.replaceAll(quote, quote + quote) + quote;
  }
  function literal(value: CellValue): string {
    if (value === null) return "NULL";
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value === "boolean")
      return sqlServer || driver === "oracle" ? String(Number(value)) : value ? "TRUE" : "FALSE";
    const text = clipboardValue(value);
    if (typeof value === "object" && value.type === "blob") {
      if (!/^[a-f0-9]*$/i.test(text)) throw new Error("Invalid binary data.");
      if (postgres) return "decode('" + text + "','hex')";
      if (sqlServer) return "0x" + text;
      if (driver === "oracle") return "HEXTORAW('" + text + "')";
      if (driver === "duckdb") return "from_hex('" + text + "')";
      if (driver === "clickhouse") return "unhex('" + text + "')";
      return "X'" + text + "'";
    }
    if (mysql && (text.includes("\\") || text.includes("\0"))) {
      // Convert UTF-8 bytes without requiring DOM or Node types in the shared core.
      const hex = encodeURIComponent(text).replace(
        /%([0-9A-F]{2})|./g,
        (part: string, byte?: string) =>
          byte?.toLowerCase() ?? part.charCodeAt(0).toString(16).padStart(2, "0"),
      );
      return "CONVERT(X'" + hex + "' USING utf8mb4)";
    }
    if (text.includes("\0")) throw new Error("Cannot copy embedded null characters as SQL text.");
    const escaped = postgres || driver === "clickhouse" ? text.replaceAll("\\", "\\\\") : text;
    return (sqlServer ? "N" : postgres ? "E" : "") + "'" + escaped.replaceAll("'", "''") + "'";
  }
  const name = typeof table === "string" ? table : table?.name;
  const schema = typeof table === "string" ? undefined : table?.schema;
  // Server table labels include the schema. Either identifier may itself contain dots.
  const target =
    schema && name?.startsWith(schema + ".")
      ? identifier(schema) + "." + identifier(name.slice(schema.length + 1))
      : identifier(name || "results");
  const names = columns.map(identifier).join(", ");
  return rows
    .map(
      (row) =>
        "INSERT INTO " + target + " (" + names + ") VALUES (" + row.map(literal).join(", ") + ");",
    )
    .join("\n");
}

/** Array of row objects for JSON fixtures, API tests and bug reports. */
export function clipboardJsonObjects(
  columns: readonly string[],
  rows: readonly (readonly CellValue[])[],
): string {
  const names = uniqueColumnNames(columns);
  const objects = rows.map((row) => {
    const record: Record<string, unknown> = Object.create(null);
    for (let i = 0; i < columns.length; i++) {
      const cell = row[i] ?? null;
      record[names[i]!] = cell === null || typeof cell !== "object" ? cell : clipboardValue(cell);
    }
    return record;
  });
  return JSON.stringify(objects, null, 2);
}
