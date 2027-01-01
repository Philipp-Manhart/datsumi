import { describe, expect, it } from "vitest";

import {
  clipboardJsonObjects,
  clipboardMarkdown,
  clipboardSqlInserts,
  clipboardTsv,
} from "./clipboard";

describe("Excel clipboard text", () => {
  it("copies only values, preserving empty cells, exact numbers and headers on request", () => {
    const rows = [
      [
        "2026-04-01 00:00:00",
        { type: "integer" as const, value: "9007199254740993" },
        "8705.63",
        null,
        "",
        false,
      ],
    ];
    expect(clipboardTsv(["day", "orders", "revenue", "null", "empty", "flag"], rows)).toBe(
      "2026-04-01 00:00:00\t9007199254740993\t8705.63\t\t\tfalse",
    );
    expect(clipboardTsv(["day", "orders", "revenue", "null", "empty", "flag"], rows, true)).toBe(
      "day\torders\trevenue\tnull\tempty\tflag\r\n2026-04-01 00:00:00\t9007199254740993\t8705.63\t\t\tfalse",
    );
  });
  it("quotes tabs, line breaks and quotes without replacing data", () => {
    expect(
      clipboardTsv(
        ["a"],
        [
          ["a\tb", "one\ntwo", 'say "hi"'],
          ["plain", "", null],
        ],
      ),
    ).toBe('"a\tb"\t"one\ntwo"\t"say ""hi"""\r\nplain\t\t');
  });
  it("refuses truncated previews instead of copying UI annotations", () => {
    expect(() => clipboardTsv(["text"], [[{ type: "text", value: "abc", length: 100 }]])).toThrow(
      "shortened",
    );
    expect(() => clipboardTsv(["blob"], [[{ type: "blob", hex: "00", bytes: 100 }]])).toThrow(
      "shortened",
    );
    expect(clipboardTsv(["blob"], [[{ type: "blob", hex: "00ff", bytes: 2 }]])).toBe("00ff");
  });
});

it("keeps exact TSV unchanged while offering a separate spreadsheet-safe text transformation", async () => {
  const { spreadsheetText } = await import("./clipboard");
  for (const value of ["=SUM(A1:A2)", "+cmd", "-cmd", "@SUM(A1)", " \t=1+1", "\n=1+1"]) {
    expect(spreadsheetText(value, true)).toBe("'" + value);
    expect(spreadsheetText(value, false)).toBe(value);
    expect(clipboardTsv(["x"], [[value]])).not.toContain("'" + value);
  }
});

it("preserves rectangular structure for wide multi-page transfers", () => {
  const columns = Array.from({ length: 80 }, (_, i) => `column_${i}`);
  const rows = Array.from({ length: 1201 }, (_, r) => columns.map((_column, c) => `${r}:${c}`));
  const text = clipboardTsv(columns, rows, true),
    lines = text.split("\r\n");
  expect(lines).toHaveLength(1202);
  expect(lines[0]?.split("\t")).toEqual(columns);
  expect(lines.at(-1)?.split("\t")).toHaveLength(80);
  expect(lines.at(-1)?.split("\t").at(-1)).toBe("1200:79");
});

describe("Markdown, SQL INSERT and JSON row clipboard formats", () => {
  it("formats GitHub-Flavored Markdown tables with escaped pipes and line breaks", () => {
    expect(
      clipboardMarkdown(
        ["id", "note"],
        [
          [1, "a | b\nc"],
          [2, null],
        ],
      ),
    ).toBe("| id | note |\n| --- | --- |\n| 1 | a \\| b<br>c |\n| 2 | NULL |");
  });

  it("formats SQL INSERT statements with quoted identifiers and escaped literals", () => {
    expect(
      clipboardSqlInserts(
        "customers",
        ["id", "name", "active", "note"],
        [
          [1, "O'Brien", true, null],
          [2, "Ada", false, { type: "blob", hex: "00ff", bytes: 2 }],
        ],
      ),
    ).toBe(
      `INSERT INTO "customers" ("id", "name", "active", "note") VALUES (1, 'O''Brien', TRUE, NULL);\n` +
        `INSERT INTO "customers" ("id", "name", "active", "note") VALUES (2, 'Ada', FALSE, X'00ff');`,
    );
  });

  it("formats JSON row objects cleanly", () => {
    expect(
      JSON.parse(
        clipboardJsonObjects(
          ["id", "name"],
          [
            [1, "Alice"],
            [2, null],
          ],
        ),
      ),
    ).toEqual([
      { id: 1, name: "Alice" },
      { id: 2, name: null },
    ]);
  });
});

it("retains duplicate labels, reserved suffixes and prototype keys", () => {
  const text = clipboardJsonObjects(["id", "id", "id_2", "__proto__"], [[1, 2, 3, 4]]);
  expect(JSON.parse(text)).toEqual([{ id: 1, id_3: 2, id_2: 3, ["__proto__"]: 4 }]);
});
it("uses the source SQL dialect for identifiers, strings and binary data", () => {
  const blob = { type: "blob", hex: "00ff", bytes: 2 } as const;
  expect(clipboardSqlInserts("a", ["b"], [[blob]], "postgres")).toContain("decode('00ff','hex')");
  expect(clipboardSqlInserts("a", ["b"], [[true]], "mssql")).toBe(
    "INSERT INTO [a] ([b]) VALUES (1);",
  );
  expect(clipboardSqlInserts("a", ["b"], [["a\\b"]], "mysql")).toContain(
    "CONVERT(X'615c62' USING utf8mb4)",
  );
  expect(() => clipboardSqlInserts("a", ["id", "id"], [[1, 2]])).toThrow(/duplicate/);
});

it("quotes schema and table independently without splitting dots inside identifiers", () => {
  const table = { schema: "sales", name: "sales.orders" };
  expect(clipboardSqlInserts(table, ["id"], [[1]], "postgres")).toBe(
    'INSERT INTO "sales"."orders" ("id") VALUES (1);',
  );
  expect(
    clipboardSqlInserts({ schema: "a.b", name: "a.b.c].d" }, ["id"], [[1]], "mssql"),
  ).toContain("[a.b].[c]].d]");
  expect(clipboardSqlInserts({ name: "sales.orders" }, ["id"], [[1]])).toContain('"sales.orders"');
});
