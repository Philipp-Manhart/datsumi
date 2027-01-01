import { describe, expect, it } from "vitest";

import { inspectionSql } from "./inspection";

describe("inspectionSql", () => {
  it("accepts portable read-only SELECT and WITH queries across SQL dialects", () => {
    expect(
      inspectionSql("postgres", "SELECT id, name FROM sales.orders WHERE total >= 10 LIMIT 5;"),
    ).toBe("SELECT id, name FROM sales.orders WHERE total >= 10 LIMIT 5");
    expect(
      inspectionSql(
        "postgres",
        'WITH top_o AS (SELECT customer_id, SUM(total) AS s FROM "sales"."orders" GROUP BY customer_id) SELECT * FROM top_o ORDER BY s DESC LIMIT 10',
      ),
    ).toContain("WITH top_o");
    expect(
      inspectionSql(
        "mysql",
        "SELECT `id`, COUNT(*) AS c FROM `orders` GROUP BY `id` HAVING COUNT(*) > 1",
      ),
    ).toContain("SELECT `id`");
    expect(
      inspectionSql("mssql", "SELECT TOP 5 [id] FROM [dbo].[orders] ORDER BY [id] DESC"),
    ).toContain("TOP 5");
    expect(inspectionSql("oracle", "SELECT 1 AS n FROM dual FETCH FIRST 5 ROWS ONLY")).toContain(
      "FETCH FIRST 5 ROWS ONLY",
    );
    expect(
      inspectionSql(
        "duckdb",
        "SELECT a.id FROM a INNER JOIN b ON a.id = b.id UNION ALL SELECT id FROM c",
      ),
    ).toContain("UNION ALL");
  });

  it("rejects writes, comments, custom functions, stacked statements, and dialect quote mismatches", () => {
    for (const [driver, sql] of [
      ["postgres", "DELETE FROM orders"],
      ["postgres", "UPDATE orders SET total = 0"],
      ["postgres", "INSERT INTO orders VALUES (1)"],
      ["postgres", "SELECT 1; DROP TABLE orders"],
      ["postgres", "SELECT /* comment */ 1"],
      ["postgres", "SELECT 1 -- comment"],
      ["postgres", "SELECT pg_sleep(10)"],
      ["postgres", "SELECT nextval('seq')"],
      ["postgres", "SELECT * INTO backup FROM orders"],
      ["postgres", "SELECT [id] FROM orders"],
      ["mysql", 'SELECT "id" FROM orders'],
      ["postgres", "SELECT `id` FROM orders"],
      ["clickhouse", "SELECT 1 SETTINGS readonly = 0"],
      ["duckdb", "COPY orders TO '/tmp/out.csv'"],
    ] as const) {
      expect(() => inspectionSql(driver, sql)).toThrow(/read-only/i);
    }
  });
});
