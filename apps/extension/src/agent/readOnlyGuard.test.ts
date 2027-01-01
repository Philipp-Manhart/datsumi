import { describe, expect, it } from "vitest";

import {
  assertAgentAccess,
  assertSafeNoSqlQuery,
  assertSafeReadOnlySql,
  formatAgentQueryResult,
} from "./readOnlyGuard";

describe("AI agent read-only SQL guardrails", () => {
  it("allows single read-only queries and safe catalog pragmas", () => {
    expect(assertSafeReadOnlySql("SELECT id, name FROM customers LIMIT 10;")).toContain("SELECT");
    expect(
      assertSafeReadOnlySql(
        "WITH top_orders AS (SELECT customer_id, SUM(total) AS s FROM orders GROUP BY 1) SELECT * FROM top_orders;",
      ),
    ).toContain("WITH");
    expect(
      assertSafeReadOnlySql("EXPLAIN SELECT * FROM orders WHERE status = 'DELETE';"),
    ).toContain("EXPLAIN");
    expect(assertSafeReadOnlySql("/* comment DROP TABLE */ SELECT 'UPDATE' AS note")).toContain(
      "SELECT",
    );
    expect(assertSafeReadOnlySql("PRAGMA table_info('customers')")).toContain("PRAGMA");
    expect(assertSafeReadOnlySql("SHOW TABLES")).toBe("SHOW TABLES");
  });

  it("blocks writes, stacked statements, write CTEs, SELECT INTO and unsafe PRAGMAs", () => {
    for (const dangerous of [
      "DELETE FROM customers",
      "UPDATE customers SET name = 'x'",
      "INSERT INTO customers VALUES (1, 'x')",
      "DROP TABLE customers",
      "SELECT 1; DROP TABLE customers",
      "WITH removed AS (DELETE FROM customers RETURNING *) SELECT * FROM removed",
      "SELECT * INTO backup_customers FROM customers",
      "COPY customers TO '/tmp/leak.csv'",
      "ATTACH DATABASE '/tmp/pwn.db' AS pwn",
      "PRAGMA writable_schema = ON",
      "PRAGMA journal_mode = WAL",
      "CALL risky_proc()",
      "SELECT $$unterminated",
    ]) {
      expect(() => assertSafeReadOnlySql(dangerous)).toThrow(
        /blocked|allowed|single|unterminated/i,
      );
    }
  });

  it("enforces opt-in setting and blocks production connections by default", () => {
    expect(() =>
      assertAgentAccess({ enabled: false, allowProduction: false, environment: "development" }),
    ).toThrow(/disabled by default/i);
    expect(() =>
      assertAgentAccess({ enabled: true, allowProduction: false, environment: "production" }),
    ).toThrow(/production connections are blocked/i);
    expect(() =>
      assertAgentAccess({ enabled: true, allowProduction: false, environment: "development" }),
    ).not.toThrow();
    expect(() =>
      assertAgentAccess({ enabled: true, allowProduction: true, environment: "production" }),
    ).not.toThrow();
  });

  it("caps returned rows and byte size for agent responses", () => {
    const formatted = formatAgentQueryResult(
      {
        kind: "table",
        columns: ["id", "payload"],
        rows: [
          [1, "alpha"],
          [2, "beta"],
          [3, "gamma"],
        ],
      },
      2,
    );
    expect(formatted).toEqual({
      columns: ["id", "payload"],
      rowCount: 2,
      totalReturnedRows: 3,
      truncated: true,
      rows: [
        { id: 1, payload: "alpha" },
        { id: 2, payload: "beta" },
      ],
    });
  });
});

it("omits an oversized first row and handles duplicate column names", () => {
  expect(
    formatAgentQueryResult({ kind: "table", columns: ["text"], rows: [["a".repeat(90000)]] }),
  ).toMatchObject({ truncated: true, rows: [] });
  expect(
    formatAgentQueryResult({ kind: "table", columns: ["id", "id"], rows: [[1, 2]] }),
  ).toMatchObject({ rows: [{ id: 1, id_2: 2 }] });
});

describe("AI agent NoSQL query guardrails", () => {
  it("allows read-only MongoDB and Redis JSON inspection queries", () => {
    expect(
      assertSafeNoSqlQuery(
        "mongodb",
        '{"collection":"orders","filter":{"status":"open"},"projection":{"_id":1}}',
      ),
    ).toContain('"orders"');
    expect(
      assertSafeNoSqlQuery(
        "mongodb",
        '{"collection":"orders","pipeline":[{"$match":{"status":"open"}},{"$count":"n"}]}',
      ),
    ).toContain('"$count"');
    expect(assertSafeNoSqlQuery("redis", '{"key":"session:42"}')).toBe('{"key":"session:42"}');
  });

  it("blocks executable MongoDB operators, write stages, and malformed Redis queries", () => {
    for (const bad of [
      "not json",
      "[]",
      '{"filter":{}}',
      '{"collection":"orders","deleteMany":{}}',
      '{"collection":"orders","filter":{"$where":"this.a == 1"}}',
      '{"collection":"orders","pipeline":[{"$out":"leak"}]}',
      '{"collection":"orders","pipeline":[{"$merge":{"into":"leak"}}]}',
    ]) {
      expect(() => assertSafeNoSqlQuery("mongodb", bad)).toThrow(
        /JSON|MongoDB|blocked|Unsupported/i,
      );
    }
    for (const bad of ["not json", "{}", '{"key":""}', '{"key":"a","value":"b"}', '{"key":1}']) {
      expect(() => assertSafeNoSqlQuery("redis", bad)).toThrow(/JSON|Redis/i);
    }
  });
});
