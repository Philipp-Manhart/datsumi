import {
  clipboardJsonObjects,
  clipboardMarkdown,
  clipboardSqlInserts,
  clipboardTsv,
  compareCells,
  type QueryResult,
} from "@datsumi/core";
import {
  tableInfoSchema,
  rowChangeSchema,
  queryResultSchema,
  type WebviewResponse,
} from "@datsumi/protocol";

type Sort = NonNullable<WebviewResponse["sort"]>;
type Table = Extract<NonNullable<WebviewResponse["result"]>, { kind: "table" }>;
interface Entry {
  readonly id: string;
  title: string;
  pinned: boolean;
  readonly connectionId: string;
  readonly connectionName: string;
  readonly query: string;
  search: string;
  busy: boolean;
  error: string | null;
  result: WebviewResponse["result"];
  resultBytes: number;
  info?: WebviewResponse["tableInfo"];
  schema?: WebviewResponse["schema"];
  editingReason?: string;
  staged?: WebviewResponse["staged"];
  previewSql?: string[];
  offset: number;
  limit: number;
  sort: Sort | null;
  pendingSearch?: symbol | undefined;
  filteredRows?: Table["rows"] | undefined;
  sortedRows: Table["rows"] | undefined;
}

export function validateResultTitle(title: string): string | undefined {
  if (!title.trim()) return "Enter a name.";
  if (title.trim().length > 80) return "Use 80 characters or fewer.";
  for (let i = 0; i < title.length; i++) {
    if (title.charCodeAt(i) < 32 || title.charCodeAt(i) === 127)
      return "Use a single line without control characters.";
  }
  return undefined;
}

/** Retains bounded snapshots. Navigating them cannot re-execute the original SQL. */
export class QueryResultsStore {
  private readonly entries: Entry[] = [];
  private activeId: string | null = null;
  private sequence = 0;

  constructor(private readonly retainedByteBudget = 128 * 1024 * 1024) {}

  begin(connectionId: string, connectionName: string, query: string, reuse = false): string {
    const current = reuse ? this.find(this.activeId ?? "") : undefined;
    const replace =
      current &&
      current.connectionId === connectionId &&
      !current.pinned &&
      !current.busy &&
      !current.staged?.length
        ? current
        : undefined;
    if (!replace && this.entries.length >= 10)
      throw new Error("Close a result tab before running another query (10 tabs maximum).");
    const number = ++this.sequence;
    const id = `result-${number}`;
    const entry: Entry = {
      id,
      pinned: false,
      title: replace?.title ?? `Query ${number}`,
      connectionId,
      connectionName,
      query: query.trim().slice(0, 2000),
      search: "",
      busy: true,
      error: null,
      result: null,
      resultBytes: 0,
      offset: 0,
      limit: 100,
      sort: null,
      sortedRows: undefined,
    };
    if (replace) this.entries.splice(this.entries.indexOf(replace), 1, entry);
    else this.entries.push(entry);
    this.activeId = id;
    return id;
  }
  complete(id: string, result: QueryResult): void {
    const entry = this.find(id);
    if (!entry) return;
    let bytes = Buffer.byteLength(
      JSON.stringify(result.kind === "table" ? { ...result, rows: [] } : result),
    );
    if (result.kind === "table") {
      for (const [index, row] of result.rows.entries()) {
        bytes += Buffer.byteLength(JSON.stringify(row)) + (index ? 1 : 0);
        if (bytes > this.retainedByteBudget) break;
      }
    }
    const retained = this.entries.reduce(
      (total, item) => total + (item === entry ? 0 : item.resultBytes),
      0,
    );
    if (retained + bytes > this.retainedByteBudget) {
      entry.busy = false;
      throw new Error(
        `Retained results exceed the ${this.retainedByteBudget / 1048576} MiB serialized-data budget. Close result tabs or narrow the query. Other tabs and drafts were kept. The query was not replayed.`,
      );
    }
    entry.result = queryResultSchema.parse(result);
    entry.resultBytes = bytes;
    entry.busy = false;
    entry.filteredRows = undefined;
    entry.sortedRows = undefined;
  }
  fail(id: string, message: string): void {
    const entry = this.find(id);
    if (entry) {
      entry.busy = false;
      entry.error = message;
    }
  }
  select(id: string): void {
    if (this.find(id)) this.activeId = id;
  }
  pin(id: string, pinned: boolean): void {
    const entry = this.find(id);
    if (entry) entry.pinned = pinned;
  }
  renameTarget(id = this.activeId ?? ""): { id: string; title: string } | undefined {
    const entry = this.find(id);
    return entry ? { id: entry.id, title: entry.title } : undefined;
  }
  rename(id: string, title: string): boolean {
    const entry = this.find(id);
    const name = title.trim();
    if (!entry || validateResultTitle(title)) return false;
    entry.title = name;
    return true;
  }
  close(id: string): void {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    this.entries.splice(index, 1);
    if (this.activeId === id)
      this.activeId = this.entries[Math.min(index, this.entries.length - 1)]?.id ?? null;
  }
  clearConnection(connectionId: string): void {
    for (const entry of [...this.entries])
      if (entry.connectionId === connectionId) this.close(entry.id);
  }
  page(id: string, offset: number, limit: number): void {
    const entry = this.find(id);
    if (
      !entry ||
      entry.result?.kind !== "table" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 500
    )
      return;
    const lastOffset =
      Math.floor(Math.max(0, (this.snapshot(id)?.rows.length ?? 0) - 1) / limit) * limit;
    entry.offset = Math.min(offset, lastOffset);
    entry.limit = limit;
  }
  sort(id: string, sort: Sort | null): void {
    const entry = this.find(id);
    if (!entry || entry.result?.kind !== "table") return;
    if (
      sort &&
      (!Number.isInteger(sort.column) ||
        sort.column < 0 ||
        sort.column >= entry.result.columns.length)
    )
      return;
    entry.sort = sort;
    entry.offset = 0;
    entry.filteredRows = undefined;
    entry.sortedRows = sort
      ? entry.result.rows
          .map((row, index) => ({ row, index }))
          .sort(
            (a, b) =>
              compareCells(a.row[sort.column] ?? null, b.row[sort.column] ?? null) *
                (sort.direction === "asc" ? 1 : -1) || a.index - b.index,
          )
          .map((item) => item.row)
      : undefined;
  }
  async searchAsync(id: string, text: string): Promise<void> {
    const entry = this.find(id);
    if (!entry || entry.result?.kind !== "table") return;
    if (!text) return this.search(id, text);
    const task = Symbol();
    entry.pendingSearch = task;
    const search = text.toLocaleLowerCase();
    const rows = entry.sortedRows ?? entry.result.rows;
    const filtered: Table["rows"] = [];
    let started = performance.now();
    for (let i = 0; i < rows.length; i++) {
      if (i % 64 === 0 && performance.now() - started > 8) {
        // oxlint-disable-next-line no-await-in-loop -- Keep the host responsive and stop superseded searches.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (entry.pendingSearch !== task || this.find(id) !== entry) return;
        if (entry.result?.kind !== "table" || (entry.sortedRows ?? entry.result.rows) !== rows)
          return this.searchAsync(id, text);
        started = performance.now();
      }
      const row = rows[i]!;
      if (matches(row, search)) filtered.push(row);
    }
    this.search(id, text);
    entry.filteredRows = filtered;
  }
  search(id: string, text: string): void {
    const entry = this.find(id);
    if (entry) {
      entry.filteredRows = undefined;
      entry.pendingSearch = undefined;
      entry.search = text;
      entry.offset = 0;
    }
  }
  snapshot(id = this.activeId ?? ""): Table | undefined {
    const entry = this.find(id);
    if (entry?.result?.kind !== "table") return undefined;
    const rows = entry.sortedRows ?? entry.result.rows;
    const search = entry.search.toLocaleLowerCase();
    return {
      ...entry.result,
      rows: search ? (entry.filteredRows ??= rows.filter((row) => matches(row, search))) : rows,
    };
  }
  /** Copy from the host snapshot, independent of the webview's current page. */
  copy(
    id: string,
    columns: readonly number[],
    headers: boolean,
    format: "tsv" | "json" | "jsonRows" | "markdown" | "sql",
  ): string {
    const chunks = this.copyChunks(id, columns, headers, format);
    let next = chunks.next();
    while (!next.done) next = chunks.next();
    return next.value;
  }
  async copyAsync(
    id: string,
    columns: readonly number[],
    headers: boolean,
    format: "tsv" | "json" | "jsonRows" | "markdown" | "sql",
    cancelled: () => boolean,
    driverFor?: (id: string) => string,
  ): Promise<string> {
    const chunks = this.copyChunks(id, columns, headers, format, driverFor);
    for (;;) {
      if (cancelled()) throw new Error("Copy cancelled. The clipboard was unchanged.");
      const next = chunks.next();
      if (next.done) return next.value;
      // oxlint-disable-next-line no-await-in-loop -- Yield between chunks to deliver cancellation.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  private *copyChunks(
    id: string,
    columns: readonly number[],
    headers: boolean,
    format: "tsv" | "json" | "jsonRows" | "markdown" | "sql",
    driverFor?: (id: string) => string,
  ): Generator<void, string> {
    const entry = this.find(id);
    const table = this.snapshot(id);
    if (!entry || !table || entry.busy)
      throw new Error("The selected result is unavailable or still running.");
    if (table.truncated)
      throw new Error(
        "The complete result exceeds the capture budget (64 MiB for SQL queries). Nothing was copied. Narrow the query or use a database-native export.",
      );
    if (
      !columns.length ||
      new Set(columns).size !== columns.length ||
      columns.some(
        (index) => !Number.isInteger(index) || index < 0 || index >= table.columns.length,
      )
    )
      throw new Error("Invalid clipboard columns.");
    const names = columns.map((index) => table.columns[index]!);
    // Use the result's column order regardless of the order of properties in a draft.
    const updates = new Map<string, NonNullable<Entry["staged"]>[number]["values"]>();
    for (const change of entry.staged ?? []) {
      if (change.kind === "update" && change.original)
        updates.set(
          JSON.stringify(table.columns.map((name) => change.original![name] ?? null)),
          change.values,
        );
    }
    const parts: string[] = [];
    let bytes = 0;
    function append(text: string) {
      bytes += Buffer.byteLength(text);
      if (bytes > 64 * 1024 * 1024)
        throw new Error(
          "The selection exceeds the 64 MiB clipboard budget. Nothing was copied. Narrow the query or export the data.",
        );
      parts.push(text);
    }
    const tableName = entry.info?.name || "results";
    const driver = format === "sql" ? driverFor?.(entry.connectionId) : undefined;
    if (format === "json") append('{"columns":' + JSON.stringify(names) + ',"rows":[');
    else if (format === "jsonRows") append("[");
    else if (format === "markdown") append(clipboardMarkdown(names, []));
    else if (format === "tsv" && headers) append(clipboardTsv(names, [], true));
    for (let i = 0; i < table.rows.length; i++) {
      if (i && i % 512 === 0) yield;
      const row = table.rows[i]!;
      const values = updates.size ? updates.get(JSON.stringify(row)) : undefined;
      const selected = columns.map((index) => {
        const name = table.columns[index]!;
        return values && Object.hasOwn(values, name) ? values[name]! : (row[index] ?? null);
      });
      if (format === "json") append((i ? "," : "") + JSON.stringify(selected));
      else if (format === "jsonRows")
        append((i ? ",\n" : "\n") + clipboardJsonObjects(names, [selected]).slice(2, -2));
      else if (format === "markdown")
        append("\n" + clipboardMarkdown(names, [selected]).split("\n")[2]!);
      else if (format === "sql")
        append((i ? "\n" : "") + clipboardSqlInserts(tableName, names, [selected], driver));
      else append((i || headers ? "\r\n" : "") + clipboardTsv(names, [selected], false));
    }
    if (format === "json") append("]}");
    else if (format === "jsonRows") append(table.rows.length ? "\n]" : "]");
    return parts.join("");
  }
  hasEdits(connectionId?: string): boolean {
    return this.entries.some(
      (entry) => (!connectionId || entry.connectionId === connectionId) && entry.staged?.length,
    );
  }
  stage(id: string, changes: readonly import("@datsumi/core").RowChange[]): void {
    const entry = this.find(id);
    if (!entry) return;
    if (JSON.stringify(entry.staged ?? []) !== JSON.stringify(changes))
      this.editState(id, changes, []);
  }
  editingContext(
    id: string,
    schema: readonly import("@datsumi/core").TableInfo[],
    info: import("@datsumi/core").TableInfo | undefined,
    reason: string,
  ): void {
    const entry = this.find(id);
    if (!entry) return;
    entry.info = info ? tableInfoSchema.parse(info) : undefined;
    entry.schema = schema.map((table) => tableInfoSchema.parse(table));
    entry.editingReason = reason;
  }
  editTarget(id = this.activeId ?? "") {
    return this.find(id);
  }
  editState(
    id: string,
    changes: readonly import("@datsumi/core").RowChange[],
    previewSql: readonly string[],
  ): void {
    const entry = this.find(id);
    if (entry) {
      entry.staged = changes.map((change) => rowChangeSchema.parse(change));
      entry.previewSql = [...previewSql];
    }
  }
  editingBusy(id: string, busy: boolean): void {
    const entry = this.find(id);
    if (entry) {
      entry.busy = busy;
      entry.error = null;
    }
  }
  state(): WebviewResponse {
    const entry = this.find(this.activeId ?? "");
    const result = entry?.result ?? null;
    const table = result?.kind === "table" ? result : undefined;
    const rows = this.snapshot()?.rows ?? [];
    return {
      type: "results/state",
      protocolVersion: 1,
      title: entry?.title ?? "Query Results",
      connectionName: entry?.connectionName ?? "Run a SQL query to see results here",
      busy: entry?.busy ?? false,
      error: entry?.error ?? null,
      result:
        table && entry
          ? { ...table, rows: rows.slice(entry.offset, entry.offset + entry.limit) }
          : result,
      page:
        table && entry
          ? {
              offset: entry.offset,
              limit: entry.limit,
              hasMore: entry.offset + entry.limit < rows.length,
              totalRows: rows.length,
            }
          : null,
      tableInfo: entry?.info,
      schema: entry?.schema,
      editingReason: entry?.editingReason,
      staged: entry?.staged,
      previewSql: entry?.previewSql,
      search: entry?.search,
      mode:
        entry?.query.trimStart().toUpperCase().startsWith("EXPLAIN QUERY PLAN") ||
        (entry &&
          /^EXPLAIN\s/i.test(entry.query) &&
          table?.columns.length === 1 &&
          table.columns[0] === "QUERY PLAN" &&
          table.rows.length <= entry.limit)
          ? "plan"
          : undefined,
      activeResultId: entry?.id ?? null,
      sort: entry?.sort ?? null,
      tabs: this.entries.map((item) => ({
        id: item.id,
        title: item.title,
        pinned: item.pinned,
        connectionName: item.connectionName,
        query: item.query,
        busy: item.busy,
        error: item.error !== null,
      })),
    };
  }
  private find(id: string): Entry | undefined {
    return this.entries.find((entry) => entry.id === id);
  }
}

function matches(row: Table["rows"][number], search: string) {
  return row.some((value) =>
    (typeof value === "object" ? JSON.stringify(value) : String(value))
      .toLocaleLowerCase()
      .includes(search),
  );
}
