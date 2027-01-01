import { tokenize } from "./completion";

/** Advisory only. SQL functions and procedures can have arbitrary side effects. */
export function productionRisk(sql: string): "destructive" | "unfiltered" | "write" | undefined {
  const tokens = tokenize(sql);
  let write = false,
    unfiltered = false;
  const pending = new Set<number>();
  for (const token of tokens) {
    if (token.kind === "symbol" && token.value === ";") {
      unfiltered ||= pending.size > 0;
      pending.clear();
    }
    if (token.kind !== "word") continue;
    const word = token.value.toUpperCase();
    if (["DROP", "TRUNCATE", "ALTER"].includes(word)) return "destructive";
    if (word === "WHERE") pending.delete(token.scope);
    if (word === "DELETE" || word === "UPDATE") {
      if (pending.has(token.scope)) unfiltered = true;
      pending.add(token.scope);
      write = true;
    }
    if (
      [
        "INSERT",
        "REPLACE",
        "MERGE",
        "UPSERT",
        "CREATE",
        "GRANT",
        "REVOKE",
        "EXEC",
        "EXECUTE",
        "CALL",
        "COPY",
        "LOAD",
        "INTO",
        "COMMIT",
      ].includes(word)
    )
      write = true;
  }
  return unfiltered || pending.size ? "unfiltered" : write ? "write" : undefined;
}
