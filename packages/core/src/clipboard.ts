import type { CellValue } from "./index";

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

function sqlIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function sqlLiteral(value: CellValue): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "object" && value.type === "blob") {
    return `X'${clipboardValue(value)}'`;
  }
  return `'${clipboardValue(value).replaceAll("'", "''")}'`;
}

/** Standard SQL INSERT statements for seeding fixtures or copying rows across databases. */
export function clipboardSqlInserts(
  tableName: string,
  columns: readonly string[],
  rows: readonly (readonly CellValue[])[],
): string {
  const target = sqlIdentifier(tableName.trim() || "results");
  const columnList = columns.map(sqlIdentifier).join(", ");
  return rows
    .map(
      (row) => `INSERT INTO ${target} (${columnList}) VALUES (${row.map(sqlLiteral).join(", ")});`,
    )
    .join("\n");
}

/** Array of row objects for JSON fixtures, API tests and bug reports. */
export function clipboardJsonObjects(
  columns: readonly string[],
  rows: readonly (readonly CellValue[])[],
): string {
  const objects = rows.map((row) => {
    const record: Record<string, unknown> = {};
    for (let i = 0; i < columns.length; i++) {
      const cell = row[i] ?? null;
      record[columns[i]!] = cell === null || typeof cell !== "object" ? cell : clipboardValue(cell);
    }
    return record;
  });
  return JSON.stringify(objects, null, 2);
}
