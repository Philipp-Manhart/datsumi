/* oxlint-disable typescript/no-unsafe-type-assertion -- Synthetic VS Code LM host for unit testing tool guardrails. */
import type { ConnectionProfile } from "@datsumi/core";
import type { DatabaseDriver } from "@datsumi/driver-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  enabled: false,
  confirm: vi.fn<() => Promise<string>>(async () => "Allow once"),
  allowProduction: false,
  maxRows: 50,
  trusted: true,
  tools: new Map<string, { invoke: (opts: { input: unknown }, token?: unknown) => unknown }>(),
}));

vi.mock("vscode", () => ({
  window: { showWarningMessage: state.confirm },
  CancellationTokenSource: class {
    token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
    cancel() {
      this.token.isCancellationRequested = true;
    }
    dispose() {}
  },
  workspace: {
    get isTrusted() {
      return state.trusted;
    },
    getConfiguration: () => ({
      inspect: (key: string) => ({
        globalValue:
          key === "agent.enabled"
            ? state.enabled
            : key === "agent.allowProduction"
              ? state.allowProduction
              : undefined,
      }),
      get: (_key: string, fallback: unknown) =>
        typeof fallback === "number" ? state.maxRows : fallback,
    }),
  },
  lm: {
    registerTool: (
      name: string,
      tool: { invoke: (opts: { input: unknown }, token?: unknown) => unknown },
    ) => {
      state.tools.set(name, tool);
      return { dispose: () => state.tools.delete(name) };
    },
  },
  LanguageModelToolResult: class {
    constructor(readonly content: unknown[]) {}
  },
  LanguageModelTextPart: class {
    constructor(readonly value: string) {}
  },
  MarkdownString: class {
    constructor(readonly value: string) {}
  },
}));

import type { ConnectionManager } from "../connections/ConnectionManager";
import { registerAgentTools } from "./LanguageModelTools";

const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };

const sqliteProfile: ConnectionProfile = {
  id: "conn-sqlite",
  name: "db.example.com",
  driverId: "sqlite",
  family: "relational",
  configuration: { path: "/tmp/private.db", readOnly: false },
};

const duckdbMemoryProfile: ConnectionProfile = {
  id: "conn-duck-mem",
  name: "Scratch DuckDB",
  driverId: "duckdb",
  family: "relational",
  configuration: { path: ":memory:", readOnly: false },
};

const prodPostgresProfile: ConnectionProfile = {
  id: "conn-prod-pg",
  name: "Prod Postgres",
  driverId: "postgres",
  family: "relational",
  configuration: {
    host: "prod.example.com",
    port: 5432,
    database: "prod",
    username: "reader",
    tls: "verify",
  },
  ssh: { host: "bastion.example.com", port: 22, username: "ops", keyPath: "" },
};

const mongoProfile: ConnectionProfile = {
  id: "conn-mongo",
  name: "Dev Mongo",
  driverId: "mongodb",
  family: "document",
  configuration: {
    endpoint: "mongodb://secretuser:secretpass@mongo.internal:27017/app?authSource=admin",
    username: "secretuser",
    readOnly: false,
  },
};

const redisProfile: ConnectionProfile = {
  id: "conn-redis",
  name: "Dev Redis",
  driverId: "redis",
  family: "key-value",
  configuration: {
    endpoint: "rediss://redis.internal:6379/0",
    username: "",
    readOnly: false,
  },
};

const profiles = [
  sqliteProfile,
  duckdbMemoryProfile,
  prodPostgresProfile,
  mongoProfile,
  redisProfile,
];

function makeConnections() {
  const sqliteDriver = {
    execute: vi.fn<() => Promise<object>>(async () => ({
      kind: "table",
      columns: ["id"],
      rows: [[1]],
    })),
    schema: vi.fn<() => Promise<unknown[]>>(async () => [
      {
        resourceId: "main.customers",
        schema: "main",
        name: "customers",
        kind: "table",
        ddl: "CREATE TABLE customers (id INT)",
        columns: [{ name: "id", type: "INT", primaryKey: 1, notNull: true }],
        indexes: [],
        foreignKeys: [],
      },
    ]),
  };
  const serverDriver = {
    inspectQuery: vi.fn<() => Promise<object>>(async () => ({
      kind: "table",
      columns: ["id", "name"],
      rows: [[1, "Alice"]],
    })),
    schema: vi.fn<() => Promise<unknown[]>>(async () => [
      {
        resourceId: "sales.orders",
        schema: "sales",
        name: "orders",
        kind: "table",
        ddl: "CREATE TABLE sales.orders (id INT)",
        columns: [{ name: "id", type: "int4", primaryKey: 1, notNull: true }],
        indexes: [],
        foreignKeys: [],
      },
    ]),
  };
  const nosqlDriver = {
    inspectQuery: vi.fn<(_session: unknown, req: { explain?: boolean }) => Promise<object>>(
      async (_session, req) =>
        req.explain
          ? { kind: "value", value: { stage: "IXSCAN" } }
          : { kind: "table", columns: ["document"], rows: [['{"_id":1}']] },
    ),
    listResources: vi.fn<() => Promise<unknown[]>>(async () => [
      { id: "users", label: "users", kind: "collection", hasChildren: false, description: "hash" },
      { id: "logs", label: "logs", kind: "collection", hasChildren: false },
    ]),
  };
  const withInspection = vi.fn<
    (
      profile: ConnectionProfile,
      signal: unknown,
      read: (driver: DatabaseDriver, session: unknown, signal: unknown) => Promise<unknown>,
    ) => Promise<unknown>
  >(async (profile, signal, read) => {
    const driver =
      profile.driverId === "sqlite"
        ? sqliteDriver
        : profile.driverId === "mongodb" || profile.driverId === "redis"
          ? nosqlDriver
          : serverDriver;
    return read(driver as unknown as DatabaseDriver, { profileId: profile.id }, signal);
  });
  const execute = vi.fn<() => Promise<unknown>>();
  return {
    execute,
    sqliteDriver,
    serverDriver,
    nosqlDriver,
    withInspection,
    manager: {
      all: () => profiles,
      get: (id: string) => {
        const found = profiles.find((p) => p.id === id);
        if (!found) throw new Error("Unknown connection");
        return found;
      },
      viewText: (key: string) =>
        key === "environment:conn-prod-pg" ? "production" : "development",
      withInspection,
      execute,
    } as unknown as ConnectionManager,
  };
}

beforeEach(() => {
  state.enabled = false;
  state.allowProduction = false;
  state.maxRows = 50;
  state.trusted = true;
  state.confirm.mockReset();
  state.confirm.mockResolvedValue("Allow once");
  state.tools.clear();
});

describe("Datsumi Language Model Tools", () => {
  it("registers all 4 tools and blocks access until datsumi.agent.enabled is turned on", () => {
    const { manager } = makeConnections();
    registerAgentTools(manager);
    expect([...state.tools.keys()]).toEqual([
      "datsumi_list_connections",
      "datsumi_describe_schema",
      "datsumi_run_readonly_query",
      "datsumi_explain_query",
    ]);
    expect(() => state.tools.get("datsumi_list_connections")!.invoke({ input: {} })).toThrow(
      /disabled by default/i,
    );
  });

  it("lists eligible non-production connections across engines without leaking hosts, paths, or credentials", () => {
    state.enabled = true;
    const { manager } = makeConnections();
    registerAgentTools(manager);

    const listed = state.tools.get("datsumi_list_connections")!.invoke({ input: {} }) as {
      content: { value: string }[];
    };
    const text = listed.content[0]!.value;
    expect(text).not.toContain("prod.example.com");
    expect(text).not.toContain("reader");
    expect(text).not.toContain("db.example.com");
    expect(text).not.toContain("secretuser");
    expect(text).not.toContain("secretpass");
    expect(text).not.toContain("/tmp/private.db");
    expect(text).not.toContain("mongo.internal");
    const parsed = JSON.parse(text) as {
      connections: {
        id: string;
        driver: string;
        family: string;
        queryLanguage: string;
        readOnly: boolean;
      }[];
    };
    expect(parsed.connections).toEqual([
      {
        id: "conn-sqlite",
        driver: "sqlite",
        family: "relational",
        queryLanguage: "sql",
        readOnly: true,
      },
      {
        id: "conn-mongo",
        driver: "mongodb",
        family: "document",
        queryLanguage: "json",
        readOnly: true,
      },
      {
        id: "conn-redis",
        driver: "redis",
        family: "key-value",
        queryLanguage: "json",
        readOnly: true,
      },
    ]);
  });

  it("supports SQLite, server SQL, MongoDB, and Redis with isolated inspection and strict validation", async () => {
    state.enabled = true;
    const { manager, execute, sqliteDriver, serverDriver, nosqlDriver, withInspection } =
      makeConnections();
    registerAgentTools(manager);

    const run = (connectionId: string, sql: string) =>
      state.tools
        .get("datsumi_run_readonly_query")!
        .invoke({ input: { connectionId, sql } }, token);
    const explain = (connectionId: string, sql: string) =>
      state.tools.get("datsumi_explain_query")!.invoke({ input: { connectionId, sql } }, token);
    const schema = (connectionId: string, tableFilter?: string) =>
      state.tools
        .get("datsumi_describe_schema")!
        .invoke({ input: { connectionId, tableFilter } }, token);

    // Production is blocked by default; in-memory DuckDB is unavailable.
    await expect(run("conn-prod-pg", "SELECT 1")).rejects.toThrow(/production/i);
    await expect(run("conn-duck-mem", "SELECT 1")).rejects.toThrow(/In-memory/i);
    expect(state.confirm).not.toHaveBeenCalled();

    // Invalid queries fail before prompting the user.
    state.allowProduction = true;
    await expect(run("conn-sqlite", "DELETE FROM customers")).rejects.toThrow(/read-only/i);
    await expect(run("conn-prod-pg", "DELETE FROM orders")).rejects.toThrow(/read-only/i);
    await expect(
      run("conn-mongo", '{"collection":"users","filter":{"$where":"1"}}'),
    ).rejects.toThrow(/blocked/i);
    await expect(run("conn-redis", '{"key":"a","extra":1}')).rejects.toThrow(/Redis key/i);
    expect(state.confirm).not.toHaveBeenCalled();

    // User cancellation prevents opening an inspection worker.
    state.confirm.mockResolvedValueOnce("Cancel");
    await expect(run("conn-sqlite", "SELECT 1")).rejects.toThrow(/cancelled/);
    expect(withInspection).not.toHaveBeenCalled();

    // SQLite uses isolated inspection + driver.execute.
    const sql = "SELECT " + " ".repeat(500) + "42";
    await run("conn-sqlite", sql);
    expect(state.confirm).toHaveBeenLastCalledWith(
      "Share database data with the AI assistant?",
      expect.objectContaining({
        detail: expect.stringContaining("sqlite: /tmp/private.db"),
      }),
      "Allow once",
    );
    expect(sqliteDriver.execute).toHaveBeenCalledWith(
      { profileId: "conn-sqlite" },
      { language: "sql", text: sql },
      expect.anything(),
    );

    // Server SQL (Postgres with SSH) uses driver.inspectQuery and shows sanitized target + SSH host.
    await run("conn-prod-pg", "SELECT id FROM sales.orders LIMIT 5");
    expect(state.confirm).toHaveBeenLastCalledWith(
      "Share database data with the AI assistant?",
      expect.objectContaining({
        detail: expect.stringContaining(
          "postgres: prod.example.com:5432/prod (via SSH bastion.example.com:22)",
        ),
      }),
      "Allow once",
    );
    expect(serverDriver.inspectQuery).toHaveBeenCalledWith(
      { profileId: "conn-prod-pg" },
      { text: "SELECT id FROM sales.orders LIMIT 5", explain: false, maxRows: 50 },
      expect.anything(),
    );

    // Server SQL schema filters by schema name as well as table name.
    const pgSchema = (await schema("conn-prod-pg", "sales")) as { content: { value: string }[] };
    expect(JSON.parse(pgSchema.content[0]!.value)).toMatchObject({
      totalTables: 1,
      tables: [{ schema: "sales", name: "orders" }],
    });

    // MongoDB strips credentials from endpoint in approval modal and supports schema + explain.
    const mongoSchema = (await schema("conn-mongo", "user")) as { content: { value: string }[] };
    expect(state.confirm).toHaveBeenLastCalledWith(
      "Share database data with the AI assistant?",
      expect.objectContaining({
        detail: expect.stringContaining("mongodb: mongodb://mongo.internal:27017/app"),
      }),
      "Allow once",
    );
    const lastDetail = (state.confirm.mock.lastCall as unknown[] | undefined)?.[1] as {
      detail: string;
    };
    expect(lastDetail.detail).not.toContain("secretpass");
    expect(JSON.parse(mongoSchema.content[0]!.value)).toMatchObject({
      totalResources: 1,
      resources: [{ id: "users", label: "users" }],
    });

    const mongoPlan = (await explain("conn-mongo", '{"collection":"users","filter":{}}')) as {
      content: { value: string }[];
    };
    expect(JSON.parse(mongoPlan.content[0]!.value)).toEqual({
      kind: "value",
      value: { stage: "IXSCAN" },
    });

    // Redis inspectQuery works with {"key":"..."}.
    await run("conn-redis", '{"key":"session:1"}');
    expect(nosqlDriver.inspectQuery).toHaveBeenLastCalledWith(
      { profileId: "conn-redis" },
      { text: '{"key":"session:1"}', explain: false, maxRows: 50 },
      expect.anything(),
    );

    // Editor session execute is never touched; untrusted workspaces are blocked.
    expect(execute).not.toHaveBeenCalled();
    state.trusted = false;
    await expect(run("conn-sqlite", "SELECT 1")).rejects.toThrow(/Trust/);
  });
});
