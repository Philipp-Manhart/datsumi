import type { ConnectionProfile } from "@datsumi/core";
import { inspectionSql } from "@datsumi/driver-sql/inspection";
import * as vscode from "vscode";

import type { ConnectionManager } from "../connections/ConnectionManager";
import { userSetting } from "../settings";
import {
  assertAgentAccess,
  assertSafeNoSqlQuery,
  assertSafeReadOnlySql,
  formatAgentQueryResult,
} from "./readOnlyGuard";

interface SchemaInput {
  connectionId: string;
  tableFilter?: string;
}
interface QueryInput {
  connectionId: string;
  sql: string;
  maxRows?: number;
}

class ResponseSizeError extends Error {}

function jsonToolResult(payload: unknown) {
  const text = JSON.stringify(payload);
  if (Buffer.byteLength(text) > 64000)
    throw new ResponseSizeError("Agent response exceeds 64,000 bytes. Narrow the request.");
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

function isLocalFileDriver(driverId: string): boolean {
  return driverId === "sqlite" || driverId === "duckdb";
}

function isNoSqlDriverId(driverId: string): driverId is "mongodb" | "redis" {
  return driverId === "mongodb" || driverId === "redis";
}

function isEligibleProfile(profile: ConnectionProfile): boolean {
  if (isLocalFileDriver(profile.driverId)) {
    return (
      typeof profile.configuration.path === "string" &&
      profile.configuration.path.length > 0 &&
      profile.configuration.path !== ":memory:"
    );
  }
  return true;
}

function formatEndpoint(raw: string): string {
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return raw.replace(/\/\/[^/@]*@/, "//");
  }
}

function targetDetail(profile: ConnectionProfile): string {
  const config = profile.configuration;
  let target: string;
  if (typeof config.path === "string") {
    target = config.path;
  } else if (typeof config.endpoint === "string") {
    target = formatEndpoint(config.endpoint);
  } else if (typeof config.host === "string") {
    const port = typeof config.port === "number" ? `:${config.port}` : "";
    const database =
      typeof config.database === "string" && config.database ? `/${config.database}` : "";
    target = `${config.host}${port}${database}`;
  } else {
    target = profile.name;
  }
  const ssh = profile.ssh ? ` (via SSH ${profile.ssh.host}:${profile.ssh.port})` : "";
  return `${profile.driverId}: ${target}${ssh}`;
}

export function registerAgentTools(connections: ConnectionManager): vscode.Disposable[] {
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
  function allowed(id: string): ConnectionProfile {
    check();
    const profile = connections.get(id);
    check(environment(profile.id));
    if (!isEligibleProfile(profile))
      throw new Error("In-memory local databases are unavailable to agent tools.");
    return profile;
  }
  async function inspect(
    id: string,
    description: string,
    token: vscode.CancellationToken,
    read: Parameters<ConnectionManager["withInspection"]>[2],
  ) {
    const profile = allowed(id);
    const target = targetDetail(profile);
    const answer = await vscode.window.showWarningMessage(
      "Share database data with the AI assistant?",
      {
        modal: true,
        detail: [target, environment(id) || "unspecified", description].join("\n\n"),
      },
      "Allow once",
    );
    if (answer !== "Allow once" || token.isCancellationRequested || allowed(id) !== profile)
      throw new Error("Agent request cancelled.");
    const source = new vscode.CancellationTokenSource();
    const cancellation = token.onCancellationRequested(() => source.cancel());
    const timer = setTimeout(() => source.cancel(), 10000);
    try {
      const payload = await connections.withInspection(profile, source.token, read);
      return jsonToolResult(payload);
    } catch (error) {
      if (error instanceof ResponseSizeError) throw error;
      throw new Error(
        source.token.isCancellationRequested
          ? "Agent request cancelled or timed out."
          : "Database inspection failed. Narrow the request or check the database locally.",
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
    const profile = allowed(connectionId);
    const safe =
      profile.driverId === "sqlite"
        ? assertSafeReadOnlySql(sql)
        : isNoSqlDriverId(profile.driverId)
          ? assertSafeNoSqlQuery(profile.driverId, sql)
          : inspectionSql(profile.driverId, sql);
    const sqliteText =
      profile.driverId === "sqlite" && explain && !/^EXPLAIN\b/i.test(safe)
        ? "EXPLAIN QUERY PLAN " + safe
        : safe;
    const description =
      profile.driverId === "sqlite" ? sqliteText : explain ? `EXPLAIN\n${safe}` : safe;
    const limit = Math.max(
      1,
      Math.min(userSetting<number>("agent.maxRows", 50), maxRows ?? 200, 200),
    );
    return inspect(connectionId, description, token, async (driver, session, signal) => {
      const result = driver.inspectQuery
        ? await driver.inspectQuery(session, { text: safe, explain, maxRows: limit }, signal)
        : await driver.execute(session, { language: "sql", text: sqliteText }, signal);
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
              isEligibleProfile(p) &&
              (environment(p.id) !== "production" || userSetting("agent.allowProduction", false)),
          );
        return jsonToolResult({
          connections: items.map((p) => ({
            id: p.id,
            driver: p.driverId,
            family: p.family,
            queryLanguage: isNoSqlDriverId(p.driverId) ? "json" : "sql",
            readOnly: true,
          })),
        });
      },
    }),
    vscode.lm.registerTool<SchemaInput>("datsumi_describe_schema", {
      async invoke({ input }, token) {
        const filter = input.tableFilter?.trim().toLowerCase();
        return inspect(
          input.connectionId,
          "Share schema metadata (tables, columns, relationships, or collections/keys)",
          token,
          async (driver, session, signal) => {
            if (driver.schema) {
              const tables = (await driver.schema(session, signal)).filter(
                (t) =>
                  !filter ||
                  t.name.toLowerCase().includes(filter) ||
                  (t.schema?.toLowerCase().includes(filter) ?? false),
              );
              return {
                totalTables: tables.length,
                truncated: tables.length > 100,
                tables: tables.slice(0, 100).map((t) => ({
                  ...(t.schema ? { schema: t.schema } : {}),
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
            }
            if (!driver.listResources) {
              throw new Error("Schema inspection is unavailable for this connection.");
            }
            const resources = (await driver.listResources(session, undefined, signal)).filter(
              (r) =>
                !filter ||
                r.label.toLowerCase().includes(filter) ||
                r.id.toLowerCase().includes(filter),
            );
            return {
              totalResources: resources.length,
              truncated: resources.length > 100,
              resources: resources.slice(0, 100).map(({ id, label, kind, description }) => ({
                id,
                label,
                kind,
                ...(description ? { description } : {}),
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
