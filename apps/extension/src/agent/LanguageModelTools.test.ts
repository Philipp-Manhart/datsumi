/* oxlint-disable typescript/no-unsafe-type-assertion -- Synthetic VS Code LM host for unit testing tool guardrails. */
import type { ConnectionProfile } from "@datsumi/core";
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

const devProfile: ConnectionProfile = {
  id: "conn-dev",
  name: "db.example.com",
  driverId: "sqlite",
  family: "relational",
  configuration: {
    path: "/tmp/private.db",
    port: 5432,
    database: "app",
    username: "postgres",
    tls: "disable",
  },
};

const prodProfile: ConnectionProfile = {
  id: "conn-prod",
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
};

function makeConnections() {
  const driver = {
    connect: vi.fn<() => Promise<object>>(async () => ({})),
    disconnect: vi.fn<() => Promise<object>>(),
    execute: vi.fn<() => Promise<object>>(async () => ({
      kind: "table",
      columns: ["id"],
      rows: [[1]],
    })),
    schema: vi.fn<() => Promise<unknown[]>>(async () => []),
  };
  const execute = vi.fn<
    () => Promise<{ kind: "table"; columns: string[]; rows: (number | string)[][] }>
  >(async () => ({
    kind: "table",
    columns: ["id", "name"],
    rows: [[1, "Alice"]],
  }));
  return {
    execute,
    driver,
    manager: {
      all: () => [devProfile, prodProfile],
      get: (id: string) => {
        const found = [devProfile, prodProfile].find((p) => p.id === id);
        if (!found) throw new Error("Unknown connection");
        return found;
      },
      viewText: (key: string) => (key === "environment:conn-prod" ? "production" : "development"),
      schema: async () => [
        {
          resourceId: "public.customers",
          schema: "public",
          name: "customers",
          kind: "table" as const,
          ddl: "CREATE TABLE customers (id INT)",
          columns: [{ name: "id", type: "int", primaryKey: 1, notNull: true }],
          indexes: [],
          foreignKeys: [],
        },
      ],
      execute,
    } as unknown as ConnectionManager,
  };
}

beforeEach(() => {
  state.enabled = false;
  state.allowProduction = false;
  state.maxRows = 50;
  state.trusted = true;
  state.tools.clear();
});

describe("Datsumi Language Model Tools", () => {
  it("registers all 4 tools and blocks access until datsumi.agent.enabled is turned on", () => {
    const { manager, driver } = makeConnections();
    registerAgentTools(manager, driver as unknown as Parameters<typeof registerAgentTools>[1]);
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

  it("lists connections without leaking hostnames or credentials and blocks production queries", async () => {
    state.enabled = true;
    const { manager, execute, driver } = makeConnections();
    registerAgentTools(manager, driver as unknown as Parameters<typeof registerAgentTools>[1]);

    const listed = state.tools.get("datsumi_list_connections")!.invoke({ input: {} }) as {
      content: { value: string }[];
    };
    const text = listed.content[0]!.value;
    expect(text).not.toContain("prod.example.com");
    expect(text).not.toContain("reader");
    const parsed = JSON.parse(text) as {
      connections: { id: string; driver: string; readOnly: boolean }[];
    };
    expect(parsed.connections).toEqual([{ id: "conn-dev", driver: "sqlite", readOnly: true }]);
    expect(text).not.toContain("db.example.com");
    const run = (connectionId: string, sql: string) =>
      state.tools
        .get("datsumi_run_readonly_query")!
        .invoke(
          { input: { connectionId, sql } },
          { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) },
        );
    await expect(run("conn-prod", "SELECT 1")).rejects.toThrow(/production/i);
    state.allowProduction = true;
    await expect(run("conn-prod", "SELECT 1")).rejects.toThrow(/SQLite/);
    await expect(run("conn-dev", "DELETE FROM customers")).rejects.toThrow(/read-only/i);
    state.confirm.mockResolvedValueOnce("Cancel");
    await expect(run("conn-dev", "SELECT 1")).rejects.toThrow(/cancelled/);
    expect(driver.connect).not.toHaveBeenCalled();
    const sql = "SELECT " + " ".repeat(500) + "42";
    await run("conn-dev", sql);
    expect(state.confirm).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ detail: expect.stringContaining(sql) }),
      "Allow once",
    );
    expect(driver.connect).toHaveBeenCalledWith(
      devProfile,
      { path: "/tmp/private.db", readOnly: true },
      expect.anything(),
    );
    expect(driver.disconnect).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
    state.trusted = false;
    await expect(run("conn-dev", "SELECT 1")).rejects.toThrow(/Trust/);
  });
});
