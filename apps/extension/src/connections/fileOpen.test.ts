import { describe, expect, it } from "vitest";

import { classifyLocalDataFile, duckdbFileQuery } from "./fileOpen";

describe("local data file opening", () => {
  it("classifies SQLite, DuckDB, Parquet and CSV files case-insensitively", () => {
    expect(classifyLocalDataFile("/data/app.sqlite")).toBe("sqlite");
    expect(classifyLocalDataFile("/data/app.SQLITE3")).toBe("sqlite");
    expect(classifyLocalDataFile("/data/dev.db")).toBe("sqlite");
    expect(classifyLocalDataFile("/data/legacy.db3")).toBe("sqlite");
    expect(classifyLocalDataFile("/data/analytics.duckdb")).toBe("duckdb");
    expect(classifyLocalDataFile("/data/analytics.DDB")).toBe("duckdb");
    expect(classifyLocalDataFile("/data/events.parquet")).toBe("parquet");
    expect(classifyLocalDataFile("/data/users.CSV")).toBe("csv");
    expect(classifyLocalDataFile("/data/notes.txt")).toBeUndefined();
  });

  it("builds safely quoted DuckDB queries for Parquet and CSV files", () => {
    expect(duckdbFileQuery("/tmp/sales.parquet", "parquet")).toBe(
      "SELECT * FROM read_parquet('/tmp/sales.parquet') LIMIT 100;\n",
    );
    expect(duckdbFileQuery("/tmp/o'brien/orders.csv", "csv")).toBe(
      "SELECT * FROM read_csv_auto('/tmp/o''brien/orders.csv') LIMIT 100;\n",
    );
    expect(() => duckdbFileQuery("/tmp/bad\npath.csv", "csv")).toThrow(/control characters/i);
  });
});
