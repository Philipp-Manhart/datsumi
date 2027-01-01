/** A small portable SELECT grammar. Never send arbitrary editor SQL to an inspection session. */
const functions = new Set(
  "COUNT SUM MIN MAX AVG ABS ROUND LOWER UPPER LENGTH LEN COALESCE NULLIF TRIM SUBSTR SUBSTRING".split(
    " ",
  ),
);
const forbidden = new Set(
  "INTO INSERT UPDATE DELETE MERGE DROP CREATE ALTER EXEC EXECUTE SET COPY OUTFILE DUMPFILE NEXTVAL CURRVAL NEXT_VALUE LOCK UNLOCK SETTINGS FORMAT EXTERNAL OPENROWSET OPENQUERY OPENDATASOURCE OPENXML ATTACH DETACH EXPORT IMPORT LOAD CALL GRANT REVOKE BEGIN COMMIT ROLLBACK TRUNCATE PROCEDURE FUNCTION PRAGMA WAITFOR KILL SHUTDOWN BACKUP RESTORE USE DBCC BULK".split(
    " ",
  ),
);

export function inspectionSql(driver: string, input: string): string {
  const fail = (): never => {
    throw new Error(
      "Use a single read-only SELECT or WITH query with simple columns, joins, filters and aggregates. Comments and custom functions are unavailable.",
    );
  };
  if (typeof input !== "string" || Buffer.byteLength(input) > 32768) return fail();
  const sql = input.trim().replace(/;$/, "").trim();
  if (!sql || /[\\\0]|--|\/\*|\*\//.test(sql)) return fail();
  const tokens: string[] = [];
  const lexer =
    /\s+|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[(?:\]\]|[^\]])*\]|[A-Za-z_][A-Za-z_0-9]*|\d+(?:\.\d+)?|<>|!=|<=|>=|[=<>.,()*+\-/%]/gy;
  for (let at = 0; at < sql.length;) {
    lexer.lastIndex = at;
    const token = lexer.exec(sql)?.[0];
    if (!token) return fail();
    at = lexer.lastIndex;
    if (!token.trim()) continue;
    if (token.startsWith("[") && driver !== "mssql") return fail();
    if (token.startsWith("`") && !["mysql", "mariadb", "clickhouse"].includes(driver))
      return fail();
    if (token.startsWith('"') && ["mysql", "mariadb"].includes(driver)) return fail();
    if (forbidden.has(token.toUpperCase())) return fail();
    tokens.push(token);
  }
  let i = 0,
    depth = 0;
  const peek = () => tokens[i]?.toUpperCase() ?? "";
  function take(word: string) {
    if (peek() !== word) return false;
    i++;
    return true;
  }
  function need(word: string) {
    if (!take(word)) fail();
  }
  function identifier() {
    const token = tokens[i++];
    if (!token || !/^[a-zA-Z_"[`]/.test(token) || /^(nextval|currval)$/i.test(token.slice(1, -1)))
      fail();
  }
  function qualified(star = false) {
    identifier();
    if (take(".")) {
      if (star && take("*")) return;
      identifier();
      if (take(".")) {
        if (star && take("*")) return;
        identifier();
      }
    }
  }
  function list(item: () => void) {
    do {
      item();
    } while (take(","));
  }
  function number() {
    if (!/^\d+$/.test(peek())) fail();
    i++;
  }
  function nested(body: () => void) {
    if (++depth > 32) fail();
    need("(");
    body();
    need(")");
    depth--;
  }
  function atom() {
    take("NOT");
    if (peek() === "(")
      nested(() => {
        if (peek() === "SELECT") select();
        else list(expression);
      });
    else if (functions.has(peek()) && tokens[i + 1] === "(") {
      i++;
      nested(() => {
        take("DISTINCT");
        if (!take("*")) list(expression);
      });
    } else if (take("-") || take("+")) number();
    else if (/^(?:\d|')/.test(peek())) i++;
    else qualified(true);
  }
  function expression() {
    atom();
    while (true) {
      if (take("IS")) {
        take("NOT");
        need("NULL");
      } else if (take("IN"))
        nested(() => {
          if (peek() === "SELECT") select();
          else list(expression);
        });
      else if (
        [
          "=",
          "<>",
          "!=",
          "<",
          ">",
          "<=",
          ">=",
          "AND",
          "OR",
          "LIKE",
          "+",
          "-",
          "*",
          "/",
          "%",
        ].includes(peek())
      ) {
        i++;
        atom();
      } else break;
    }
  }
  function table() {
    if (peek() === "(") nested(select);
    else qualified();
    if (take("AS")) identifier();
    else if (
      /^[A-Z_"]/.test(peek()) &&
      ![
        "INNER",
        "LEFT",
        "RIGHT",
        "FULL",
        "JOIN",
        "WHERE",
        "GROUP",
        "HAVING",
        "ORDER",
        "UNION",
        "LIMIT",
        "OFFSET",
        "FETCH",
        "ON",
      ].includes(peek())
    )
      identifier();
  }
  function select() {
    need("SELECT");
    take("DISTINCT");
    if (driver === "mssql" && take("TOP")) {
      if (peek() === "(") nested(number);
      else number();
    }
    list(() => {
      if (!take("*")) expression();
      if (take("AS")) identifier();
    });
    if (take("FROM")) {
      table();
      while (["INNER", "LEFT", "RIGHT", "FULL", "JOIN"].includes(peek())) {
        if (!take("JOIN")) {
          i++;
          take("OUTER");
          need("JOIN");
        }
        table();
        need("ON");
        expression();
      }
    }
    if (take("WHERE")) expression();
    if (take("GROUP")) {
      need("BY");
      list(expression);
    }
    if (take("HAVING")) expression();
    if (take("ORDER")) {
      need("BY");
      list(() => {
        expression();
        if (!take("ASC")) take("DESC");
      });
    }
    if (take("LIMIT")) number();
    if (take("OFFSET")) {
      number();
      take("ROWS");
    }
    if (take("FETCH")) {
      if (!take("FIRST")) need("NEXT");
      number();
      need("ROWS");
      need("ONLY");
    }
  }
  if (take("WITH"))
    list(() => {
      identifier();
      need("AS");
      nested(select);
    });
  select();
  while (take("UNION")) {
    take("ALL");
    select();
  }
  if (i !== tokens.length) fail();
  return sql;
}
