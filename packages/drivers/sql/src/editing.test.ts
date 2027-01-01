import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TableInfo } from "@datsumi/core";
import { describe, expect, it, vi } from "vitest";

import type { Backend } from "./backend";
import type { ServerDriver } from "./configuration";
import { ServerDatabase } from "./database";

const info: TableInfo = {
  resourceId: '["main","items"]',
  name: "main.items",
  kind: "table",
  editable: true,
  ddl: "",
  foreignKeys: [],
  indexes: [],
  columns: ["id", "note"].map((name, index) => ({
    name,
    type: index ? "CLOB" : "NUMBER",
    primaryKey: index ? 0 : 1,
    notNull: !index,
    defaultValue: null,
    generated: false,
  })),
};
const request = {
  resourceId: info.resourceId,
  changes: [
    { kind: "update" as const, original: { id: 1, note: "before" }, values: { note: "after" } },
  ],
};
function fixture(driver: ServerDriver | "duckdb", nested = false) {
  const run = vi.fn<Backend["run"]>(async () => [
    { columns: [], rows: [], affected: 1, truncated: false },
  ]);
  const close = vi.fn<Backend["close"]>(async () => {});
  const db = new ServerDatabase(
    driver,
    { run, close, inTransaction: async () => nested },
    { database: "db", readOnly: false },
  );
  const schema = vi.spyOn(db, "schema").mockResolvedValue([info]);
  return { db, run, close, schema };
}
describe("staged edit transaction boundaries", () => {
  it.each(["duckdb", "libsql", "turso"] as const)(
    "%s refuses nested edits before any write",
    async (driver) => {
      const { db, run } = fixture(driver, true);
      expect(await db.changes(request, false)).toHaveLength(1);
      await expect(db.changes(request, true)).rejects.toThrow("open SQL transaction");
      expect(run).not.toHaveBeenCalled();
    },
  );
  it("starts Oracle batches implicitly and compares complete CLOB originals", async () => {
    const { db, run } = fixture("oracle");
    await db.changes(request, true);
    expect(run.mock.calls.map((call) => call[0])).toEqual([
      'UPDATE "main"."items" SET "note" = :1 WHERE "id" = :2 AND DBMS_LOB.COMPARE("note", TO_CLOB(:3)) = 0',
      "COMMIT",
    ]);
    expect(run.mock.calls[0]?.[1]).toEqual(["after", 1, "before"]);
  });
  it("preserves Oracle's existing transaction and rolls conflicts back only to its savepoint", async () => {
    const { db, run } = fixture("oracle", true);
    run.mockImplementation(async (text) => [
      { columns: [], rows: [], affected: text.startsWith("UPDATE") ? 0 : 1, truncated: false },
    ]);
    await expect(db.changes(request, true)).rejects.toThrow("Edit conflict");
    expect(
      run.mock.calls.map((call) => call[0]).filter((text) => !text.startsWith("UPDATE")),
    ).toEqual(["SAVEPOINT datsumi_batch", "ROLLBACK TO datsumi_batch"]);
  });
  it("does not attempt unsupported Oracle RELEASE SAVEPOINT or commit the caller's work", async () => {
    const { db, run } = fixture("oracle", true);
    await db.changes(request, true);
    expect(
      run.mock.calls.map((call) => call[0]).filter((text) => !text.startsWith("UPDATE")),
    ).toEqual(["SAVEPOINT datsumi_batch"]);
  });
  it("closes the session if rollback cannot be confirmed, without retrying writes", async () => {
    const { db, run, close } = fixture("libsql");
    run.mockImplementation(async (text) => {
      if (text === "ROLLBACK") throw new Error("disconnected");
      return [
        { columns: [], rows: [], affected: text.startsWith("UPDATE") ? 0 : 1, truncated: false },
      ];
    });
    await expect(db.changes(request, true)).rejects.toThrow("rollback could not be confirmed");
    expect(close).toHaveBeenCalledOnce();
    expect(run.mock.calls.filter((call) => call[0].startsWith("UPDATE"))).toHaveLength(1);
  });
});

it("never retries after COMMIT acknowledgement is lost, even if rollback might appear successful", async () => {
  const { db, run, close } = fixture("postgres");
  run.mockImplementation(async (text) => {
    if (text === "COMMIT") throw new Error("connection reset after server commit");
    return [{ columns: [], rows: [], affected: 1, truncated: false }];
  });
  await expect(db.changes(request, true)).rejects.toThrow("Write outcome unknown");
  await expect(db.changes(request, true)).rejects.toThrow("Write outcome unknown");
  await expect(db.changes(request, false)).rejects.toThrow("Write outcome unknown");
  expect(close).toHaveBeenCalledOnce();
  expect(run.mock.calls.filter(([text]) => text.startsWith("UPDATE"))).toHaveLength(1);
  expect(run.mock.calls.some(([text]) => text === "ROLLBACK")).toBe(false);
});

describe("server paging", () => {
  it("sorts ties by key, seeks sequential integer pages and resets on jumps", async () => {
    const { run, db, schema } = fixture("postgres");
    schema.mockResolvedValue([
      { ...info, columns: [{ ...info.columns[0]!, type: "integer" }, info.columns[1]!] },
    ]);
    run.mockResolvedValue([
      {
        columns: [],
        rows: [
          [3, "a"],
          [4, "a"],
        ],
        affected: 0,
        truncated: false,
      },
    ]);
    const page = { resourceId: info.resourceId, offset: 0, limit: 1 };
    await db.browse({ ...page, order: { column: "note", direction: "desc" } });
    expect(run.mock.calls[0]?.[0]).toContain('ORDER BY "note" DESC, "id"');
    await db.browse(page);
    await db.browse({ ...page, offset: 1 });
    expect(run.mock.calls[2]?.[0]).toContain('WHERE "id" > $1 ORDER BY "id" LIMIT 2 OFFSET 0');
    expect(run.mock.calls[2]?.[1]).toEqual([3]);
    await db.browse({ ...page, offset: 5 });
    expect(run.mock.calls[3]?.[0]).toContain("OFFSET 5");
  });
  it("caches metadata until invalidated and scopes PostgreSQL catalog requests", async () => {
    const { run, db, schema } = fixture("postgres");
    schema.mockRestore();
    await db.schema();
    await db.schema();
    expect(run).toHaveBeenCalledTimes(5);
    await db.execute({ language: "sql", text: "ALTER TABLE items ADD COLUMN x INTEGER" });
    await db.schema(info.resourceId);
    expect(run).toHaveBeenCalledTimes(11);
    for (const [text, values] of run.mock.calls.slice(-5)) {
      expect(text).toContain("=$1 AND ");
      expect(values).toEqual(["main", "items"]);
    }
  });
});

it.each([true, false])(
  "exports multiple pages with one metadata lookup, preserving caller transactions (nested=%s)",
  async (nested) => {
    const { db, run, schema } = fixture("postgres", nested);
    const directory = await mkdtemp(join(tmpdir(), "datsumi-export-"));
    const path = join(directory, "rows.json");
    try {
      schema.mockResolvedValue([
        { ...info, columns: [{ ...info.columns[0]!, type: "integer" }, info.columns[1]!] },
      ]);
      run.mockImplementation(async (text, values) => {
        const next = values?.[0] === 500;
        const rows = text.startsWith("SELECT")
          ? Array.from({ length: next ? 1 : 501 }, (_, i) => [next ? 501 : i + 1, "same"])
          : [];
        return [
          {
            columns: [
              { name: "id", dataType: "integer" },
              { name: "note", dataType: "text" },
            ],
            rows,
            affected: 0,
            truncated: false,
          },
        ];
      });
      expect(
        await db.export({
          path,
          format: "json",
          request: { resourceId: info.resourceId, offset: 0, limit: 500 },
        }),
      ).toBe(501);
      expect(schema).toHaveBeenCalledTimes(1);
      expect(JSON.parse(await readFile(path, "utf8"))).toEqual(
        Array.from({ length: 501 }, (_, i) => ({ id: i + 1, note: "same" })),
      );
      expect(
        run.mock.calls.map(([text]) => text).filter((text) => !text.startsWith("SELECT")),
      ).toEqual(nested ? [] : ["BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", "ROLLBACK"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
