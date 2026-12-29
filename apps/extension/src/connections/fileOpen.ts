/* oxlint-disable no-control-regex -- Reject control characters in SQL file paths. */
import { extname } from "node:path";

export type LocalDataFileKind = "sqlite" | "duckdb" | "parquet" | "csv";

const EXTENSIONS: Record<string, LocalDataFileKind> = {
  ".sqlite": "sqlite",
  ".sqlite3": "sqlite",
  ".db": "sqlite",
  ".db3": "sqlite",
  ".duckdb": "duckdb",
  ".ddb": "duckdb",
  ".parquet": "parquet",
  ".csv": "csv",
};

export function classifyLocalDataFile(filePath: string): LocalDataFileKind | undefined {
  return EXTENSIONS[extname(filePath).toLowerCase()];
}

export function duckdbFileQuery(filePath: string, kind: "parquet" | "csv"): string {
  if (!filePath.trim() || /[\x00-\x1f]/.test(filePath)) {
    throw new Error("Choose a valid file path without control characters.");
  }
  const escaped = filePath.replaceAll("'", "''");
  const reader = kind === "parquet" ? "read_parquet" : "read_csv_auto";
  return `SELECT * FROM ${reader}('${escaped}') LIMIT 100;\n`;
}
