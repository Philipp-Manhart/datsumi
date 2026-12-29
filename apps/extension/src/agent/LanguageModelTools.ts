import type { SqliteDriver, SqliteSession } from "@datsumi/driver-sqlite";
import * as vscode from "vscode";

import type { ConnectionManager } from "../connections/ConnectionManager";
import { userSetting } from "../settings";
import { assertAgentAccess, assertSafeReadOnlySql, formatAgentQueryResult } from "./readOnlyGuard";

interface SchemaInput {
  connectionId: string;
  tableFilter?: string;
}
interface QueryInput {
  connectionId: string;
  sql: string;
  maxRows?: number;
}

function jsonToolResult(payload: unknown) {
  const text = JSON.stringify(payload);
  if (Buffer.byteLength(text) > 64000)
    throw new Error("Agent response exceeds 64,000 bytes. Narrow the request.");
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

export function registerAgentTools(
  connections: ConnectionManager,
  driver: SqliteDriver,
): vscode.Disposable[] {
  if (typeof vscode.lm?.registerTool !== "function") return [];
  function check(environment?: string) {
    if (!vscode.workspace.isTrusted)
      throw new Error("Trust this workspace before using agent tools.");
    assertAgentAccess({
      enabled: userSetting("agent.enabled", false),
      allowProduction: userSetting("agent.allowProduction", false),
      environment,
    });
  }
  const environment = (id: string) => connections.viewText("environment:" + id);
  function allowed(id: string) {
    check();
    const profile = connections.get(id);
    check(environment(profile.id));
    if (profile.driverId !== "sqlite" || typeof profile.configuration.path !== "string")
      throw new Error("Agent access requires a local SQLite database.");
    return profile;
  }
  async function inspect(
    id: string,
    description: string,
    token: vscode.CancellationToken,
    read: (session: SqliteSession, signal: vscode.CancellationToken) => Promise<unknown>,
  ) {
    const profile = allowed(id);
    const path = profile.configuration.path;
    const answer = await vscode.window.showWarningMessage(
      "Share SQLite data with the AI assistant?",
      {
        modal: true,
        detail: [String(path), environment(id) ?? "unspecified", description].join("\n\n"),
      },
      "Allow once",
    );
    if (
      answer !== "Allow once" ||
      token.isCancellationRequested ||
      allowed(id).configuration.path !== path
    )
      throw new Error("Agent request cancelled.");
    const source = new vscode.CancellationTokenSource();
    const cancellation = token.onCancellationRequested(() => source.cancel());
    const timer = setTimeout(() => source.cancel(), 10000);
    try {
      const session = await driver.connect(profile, { path, readOnly: true }, source.token);
      try {
        return jsonToolResult(await read(session, source.token));
      } finally {
        await driver.disconnect(session);
      }
    } catch {
      throw new Error(
        source.token.isCancellationRequested
          ? "Agent request cancelled or timed out."
          : "SQLite inspection failed. Narrow the request or check the database locally.",
      );
    } finally {
      clearTimeout(timer);
      cancellation.dispose();
      source.dispose();
    }
  }
  function query(
    { connectionId, sql, maxRows }: QueryInput,
    token: vscode.CancellationToken,
    explain: boolean,
  ) {
    allowed(connectionId);
    const safe = assertSafeReadOnlySql(sql);
    const text = explain && !/^EXPLAIN\b/i.test(safe) ? "EXPLAIN QUERY PLAN " + safe : safe;
    const limit = Math.min(userSetting<number>("agent.maxRows", 50), maxRows ?? 200, 200);
    return inspect(connectionId, text, token, async (session, signal) => {
      const result = await driver.execute(session, { language: "sql", text }, signal);
      return formatAgentQueryResult(result, limit);
    });
  }
  return [
    vscode.lm.registerTool("datsumi_list_connections", {
      invoke() {
        check();
        const items = connections
          .all()
          .filter(
            (p) =>
              p.driverId === "sqlite" &&
              (environment(p.id) !== "production" || userSetting("agent.allowProduction", false)),
          );
        return jsonToolResult({
          connections: items.map((p) => ({ id: p.id, driver: "sqlite", readOnly: true })),
        });
      },
    }),
    vscode.lm.registerTool<SchemaInput>("datsumi_describe_schema", {
      async invoke({ input }, token) {
        const filter = input.tableFilter?.trim().toLowerCase();
        return inspect(
          input.connectionId,
          "Share table and column names, data types, and relationships",
          token,
          async (session, signal) => {
            const tables = (await driver.schema(session, signal)).filter(
              (t) => !filter || t.name.toLowerCase().includes(filter),
            );
            return {
              totalTables: tables.length,
              truncated: tables.length > 100,
              tables: tables.slice(0, 100).map((t) => ({
                name: t.name,
                kind: t.kind,
                columns: t.columns.map(({ name, type, primaryKey, notNull }) => ({
                  name,
                  type,
                  primaryKey,
                  notNull,
                })),
                foreignKeys: t.foreignKeys,
              })),
            };
          },
        );
      },
    }),
    vscode.lm.registerTool<QueryInput>("datsumi_run_readonly_query", {
      async invoke({ input }, token) {
        return query(input, token, false);
      },
    }),
    vscode.lm.registerTool<QueryInput>("datsumi_explain_query", {
      async invoke({ input }, token) {
        return query(input, token, true);
      },
    }),
  ];
}
