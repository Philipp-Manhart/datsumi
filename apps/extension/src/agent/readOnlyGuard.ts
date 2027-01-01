import { uniqueColumnNames, type CellValue, type QueryResult } from "@datsumi/core";

const MAX_SQL_BYTES = 32_768;

const ALLOWED_LEADING = new Set([
  "SELECT",
  "WITH",
  "EXPLAIN",
  "SHOW",
  "DESCRIBE",
  "DESC",
  "VALUES",
  "PRAGMA",
]);

const SAFE_PRAGMAS = new Set([
  "TABLE_INFO",
  "TABLE_XINFO",
  "TABLE_LIST",
  "INDEX_LIST",
  "INDEX_INFO",
  "FOREIGN_KEY_LIST",
]);

const FORBIDDEN_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "UPSERT",
  "REPLACE",
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "GRANT",
  "REVOKE",
  "CALL",
  "EXEC",
  "EXECUTE",
  "COPY",
  "EXPORT",
  "IMPORT",
  "LOAD",
  "INSTALL",
  "SET",
  "RESET",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "LOCK",
  "UNLOCK",
  "DO",
  "INTO",
]);

/** Strip comments and string/identifier literals while preserving statement structure and semicolons. */
function stripSqlLiteralsAndComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    // Line comment: -- ...
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
      continue;
    }

    // Block comment: /* ... */
    if (ch === "/" && next === "*") {
      i += 2;
      let depth = 1;
      while (i < sql.length && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (sql[i] === "*" && sql[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth > 0) throw new Error("Unterminated block comment in SQL.");
      out += " ";
      continue;
    }

    // Single-quoted string, double-quoted identifier, or backtick identifier
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i++;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === "\\" && quote === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) throw new Error("Unterminated quoted literal in SQL.");
      out += " '' ";
      continue;
    }

    // PostgreSQL dollar-quoted string: $$...$$ or $tag$...$tag$
    if (ch === "$") {
      const tagMatch = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end < 0) throw new Error("Unterminated dollar-quoted string in SQL.");
        i = end + tag.length;
        out += " '' ";
        continue;
      }
    }

    out += ch;
    i++;
  }
  return out;
}

export function assertSafeReadOnlySql(sql: string): string {
  if (sql.includes("\0")) throw new Error("Invalid SQL text.");
  const trimmed = sql.trim();
  if (!trimmed) throw new Error("Provide a read-only SQL query.");
  if (Buffer.byteLength(trimmed, "utf8") > MAX_SQL_BYTES) {
    throw new Error("SQL query exceeds the 32 KiB limit for AI agent tools.");
  }

  const stripped = stripSqlLiteralsAndComments(trimmed).trim();
  if (!stripped) throw new Error("Provide a read-only SQL query.");

  // Reject multiple statements (only a single optional trailing semicolon is allowed).
  const withoutTrailingSemicolon = stripped.replace(/;\s*$/, "");
  if (withoutTrailingSemicolon.includes(";")) {
    throw new Error("Only a single read-only SQL statement is allowed.");
  }

  const words = withoutTrailingSemicolon.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
  const first = words[0]?.toUpperCase();
  if (!first || !ALLOWED_LEADING.has(first)) {
    throw new Error(
      `Only read-only queries (${[...ALLOWED_LEADING].join(", ")}) are allowed for AI agent tools.`,
    );
  }

  if (first === "PRAGMA") {
    if (withoutTrailingSemicolon.includes("=")) {
      throw new Error("PRAGMA assignments are blocked for AI agent tools.");
    }
    const pragmaName = words[1]?.toUpperCase();
    if (!pragmaName || !SAFE_PRAGMAS.has(pragmaName)) {
      throw new Error(
        `Only catalog inspection PRAGMAs (${[...SAFE_PRAGMAS].join(", ")}) are allowed.`,
      );
    }
  }

  for (const word of words) {
    const upper = word.toUpperCase();
    if (FORBIDDEN_KEYWORDS.has(upper)) {
      throw new Error(`Keyword "${upper}" is blocked in read-only AI agent queries.`);
    }
  }

  return trimmed;
}

const MONGO_KEYS = new Set(["collection", "filter", "projection", "sort", "pipeline"]);
const MONGO_PIPELINE_STAGES = new Set([
  "$match",
  "$project",
  "$sort",
  "$limit",
  "$skip",
  "$group",
  "$unwind",
  "$count",
  "$addFields",
]);
const FORBIDDEN_MONGO_OPERATORS = new Set(["$where", "$function", "$accumulator"]);

function assertSafeMongoValue(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertSafeMongoValue(item);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_MONGO_OPERATORS.has(key)) {
      throw new Error(`Operator "${key}" is blocked in read-only AI agent queries.`);
    }
    assertSafeMongoValue(entry);
  }
}

export function assertSafeNoSqlQuery(driverId: "mongodb" | "redis", input: string): string {
  if (typeof input !== "string" || input.includes("\0")) throw new Error("Invalid query text.");
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Provide a read-only JSON query.");
  if (Buffer.byteLength(trimmed, "utf8") > MAX_SQL_BYTES) {
    throw new Error("Query exceeds the 32 KiB limit for AI agent tools.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Provide a valid JSON object for NoSQL read-only inspection.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Provide a JSON object for NoSQL read-only inspection.");
  }
  const spec = parsed as Record<string, unknown>;
  if (driverId === "redis") {
    const keys = Object.keys(spec);
    if (keys.length !== 1 || keys[0] !== "key" || typeof spec.key !== "string" || !spec.key) {
      throw new Error('Use {"key":"name"} to inspect a Redis key.');
    }
    return trimmed;
  }
  assertSafeMongoValue(spec);
  if (
    typeof spec.collection !== "string" ||
    !spec.collection.trim() ||
    Object.keys(spec).some((key) => !MONGO_KEYS.has(key))
  ) {
    throw new Error("Expected a MongoDB collection and read-only filter or pipeline.");
  }
  if (spec.pipeline !== undefined) {
    if (
      !Array.isArray(spec.pipeline) ||
      spec.pipeline.some((stage: unknown) => {
        if (!stage || typeof stage !== "object" || Array.isArray(stage)) return true;
        const stageKeys = Object.keys(stage);
        return stageKeys.length !== 1 || !MONGO_PIPELINE_STAGES.has(stageKeys[0]!);
      })
    ) {
      throw new Error("Unsupported MongoDB inspection pipeline stage.");
    }
  }
  return trimmed;
}

export function assertAgentAccess({
  enabled,
  allowProduction,
  environment,
}: {
  enabled: boolean;
  allowProduction: boolean;
  environment?: string | undefined;
}): void {
  if (!enabled) {
    throw new Error(
      "Datsumi AI agent tools are disabled by default. Enable `datsumi.agent.enabled` in Settings to allow read-only database inspection.",
    );
  }
  if (environment === "production" && !allowProduction) {
    throw new Error(
      "Production connections are blocked for AI agent tools by default. Enable `datsumi.agent.allowProduction` only if you intentionally want read-only agent access to production.",
    );
  }
}

function serializeAgentCell(value: CellValue): unknown {
  if (value === null || typeof value !== "object") return value;
  if (value.type === "blob") return `<BLOB ${value.bytes} bytes>`;
  if (value.type === "text") {
    return value.value.length < value.length
      ? `${value.value}… (${value.length} chars)`
      : value.value;
  }
  return value.value;
}

export function formatAgentQueryResult(
  result: QueryResult,
  maxRows = 50,
  maxBytes = 64_000,
): Record<string, unknown> {
  if (result.kind !== "table") {
    return {
      kind: result.kind,
      ...(result.kind === "value" ? { value: result.value } : {}),
    };
  }

  const limit = Math.max(1, Math.min(200, Math.floor(maxRows)));
  const rows: Record<string, unknown>[] = [];
  const columns = uniqueColumnNames(result.columns);
  let bytes = Buffer.byteLength(JSON.stringify(columns)) + 256;
  let truncated = result.truncated === true;

  for (let i = 0; i < result.rows.length; i++) {
    if (i >= limit) {
      truncated = true;
      break;
    }
    const rawRow = result.rows[i]!;
    const obj: Record<string, unknown> = Object.create(null);
    for (let c = 0; c < result.columns.length; c++) {
      obj[columns[c]!] = serializeAgentCell(rawRow[c] ?? null);
    }
    const rowSize = Buffer.byteLength(JSON.stringify(obj), "utf8");
    if (bytes + rowSize + 1 > maxBytes) {
      truncated = true;
      break;
    }
    bytes += rowSize + 1;
    rows.push(obj);
  }

  return {
    columns,
    rowCount: rows.length,
    totalReturnedRows: result.rows.length,
    truncated,
    rows,
  };
}
