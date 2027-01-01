import { spreadsheetText } from "@datsumi/core";
import type { CellValue, QueryResult, RowChange } from "@datsumi/core";
type Table = Extract<QueryResult, { kind: "table" }>;
const maxCsvRecordSize = 1024 * 1024;
export function serializeResult(result: Table, format: "csv" | "json", safe = false): string {
  if (format === "json")
    return (
      JSON.stringify(
        { columns: result.columns, rows: result.rows, truncated: result.truncated ?? false },
        null,
        2,
      ) + "\n"
    );
  const csv = (value: CellValue) =>
    '"' +
    (value === null
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : typeof value === "string"
          ? spreadsheetText(value, safe)
          : String(value)
    ).replaceAll('"', '""') +
    '"';
  return (
    [result.columns.map(csv).join(","), ...result.rows.map((row) => row.map(csv).join(","))].join(
      "\r\n",
    ) + "\r\n"
  );
}
export function parseCsv(text: string): string[][] {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const rows: string[][] = [];
  let expectedColumns: number | undefined;
  let i = 0;
  while (i < input.length) {
    while (i < input.length && (input[i] === "\r" || input[i] === "\n")) i++;
    if (i >= input.length) break;
    const recordStart = i;
    const row: string[] = [];
    for (;;) {
      if (input[i] === '"') {
        i++;
        let field = "";
        for (;;) {
          const quote = input.indexOf('"', i);
          if (quote === -1) throw new Error("Invalid CSV: unclosed quoted field.");
          field += input.slice(i, quote);
          i = quote + 1;
          if (i - recordStart > maxCsvRecordSize)
            throw new Error("Invalid CSV: record exceeds maximum size.");
          if (input[i] === '"') {
            field += '"';
            i++;
          } else break;
        }
        row.push(field);
        if (i >= input.length) break;
        if (input[i] === ",") {
          i++;
          continue;
        }
        if (input[i] === "\r" || input[i] === "\n") {
          if (input[i] === "\r" && input[i + 1] === "\n") i += 2;
          else i++;
          break;
        }
        throw new Error("Invalid CSV: unexpected character after closing quote.");
      }
      const start = i;
      while (i < input.length) {
        const ch = input[i];
        if (ch === "," || ch === "\r" || ch === "\n") break;
        if (ch === '"') throw new Error("Invalid CSV: unexpected quote in unquoted field.");
        i++;
      }
      if (i - recordStart > maxCsvRecordSize)
        throw new Error("Invalid CSV: record exceeds maximum size.");
      row.push(input.slice(start, i));
      if (i >= input.length) break;
      if (input[i] === ",") {
        i++;
        continue;
      }
      if (input[i] === "\r" && input[i + 1] === "\n") i += 2;
      else i++;
      break;
    }
    if (expectedColumns === undefined) expectedColumns = row.length;
    else if (row.length !== expectedColumns)
      throw new Error(
        `Invalid CSV record length: expected ${expectedColumns} columns, got ${row.length}.`,
      );
    rows.push(row);
  }
  return rows;
}

/** Only unambiguous scalar fields are imported. The review step still owns writes. */
export function parseJsonRows(text: string, columns: readonly string[]): RowChange[] {
  const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!Array.isArray(data) || data.length < 1 || data.length > 1000)
    throw new Error("Use a JSON array with 1–1,000 row objects.");
  const names = new Set(columns);
  return data.map((record: unknown, index) => {
    if (
      !record ||
      typeof record !== "object" ||
      Array.isArray(record) ||
      !Object.keys(record).length
    )
      throw new Error("Expected an object at row " + (index + 1));
    const fields = Object.entries(record).map(([key, value]: [string, unknown]) => {
      if (!names.has(key) || key === "__proto__")
        throw new Error("Unknown or unavailable column at row " + (index + 1) + ": " + key);
      if (
        value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" &&
          Number.isFinite(value) &&
          (!Number.isInteger(value) || Number.isSafeInteger(value)))
      )
        return [key, value] as const;
      throw new Error("Use scalar JSON values and quote large integers at row " + (index + 1));
    });
    return { kind: "insert", values: Object.fromEntries(fields) };
  });
}
