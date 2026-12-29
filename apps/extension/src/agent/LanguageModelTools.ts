import * as vscode from "vscode";

import type { ConnectionManager } from "../connections/ConnectionManager";
import { userSetting } from "../settings";
import { assertAgentAccess, assertSafeReadOnlySql, formatAgentQueryResult } from "./readOnlyGuard";

interface ConnectionInput {
  connectionId: string;
}

interface SchemaInput extends ConnectionInput {
  tableFilter?: string;
}

interface QueryInput extends ConnectionInput {
  sql: string;
  maxRows?: number;
}

interface ExplainInput extends ConnectionInput {
  sql: string;
}

function agentSettings() {
  return {
    enabled: userSetting("agent.enabled", false),
    allowProduction: userSetting("agent.allowProduction", false),
    maxRows: vscode.workspace.getConfiguration("datsumi").get<number>("agent.maxRows", 50),
  };
}

function jsonToolResult(payload: unknown): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([
    new vscode.LanguageModelTextPart(JSON.stringify(payload, null, 2)),
  ]);
}

function assertWorkspaceTrusted(): void {
  if (!vscode.workspace.isTrusted) {
    throw new Error("Trust this workspace before allowing AI agent database inspection.");
  }
}

export function registerAgentTools(connections: ConnectionManager): vscode.Disposable[] {
  if (typeof vscode.lm?.registerTool !== "function") return [];

  const getAllowedProfile = (connectionId: string) => {
    assertWorkspaceTrusted();
    const settings = agentSettings();
    const profile = connections.get(connectionId);
    const environment = connections.viewText(`environment:${profile.id}`);
    assertAgentAccess({
      enabled: settings.enabled,
      allowProduction: settings.allowProduction,
      environment,
    });
    return { profile, environment, settings };
  };

  return [
    vscode.lm.registerTool<Record<string, never>>("datsumi_list_connections", {
      prepareInvocation: () => ({
        invocationMessage: "Listing Datsumi database connections (metadata only)",
      }),
      invoke: () => {
        assertWorkspaceTrusted();
        const settings = agentSettings();
        assertAgentAccess({ enabled: settings.enabled, allowProduction: settings.allowProduction });
        const items = connections.all().map((profile) => {
          const environment = connections.viewText(`environment:${profile.id}`) ?? "unspecified";
          const blockedProduction = environment === "production" && !settings.allowProduction;
          return {
            id: profile.id,
            name: profile.name,
            driver: profile.driverId,
            family: profile.family,
            environment,
            readOnly: profile.configuration.readOnly === true,
            agentAllowed: !blockedProduction && profile.family === "relational",
          };
        });
        return jsonToolResult({ connections: items });
      },
    }),

    vscode.lm.registerTool<SchemaInput>("datsumi_describe_schema", {
      prepareInvocation: ({ input }) => ({
        invocationMessage: `Inspecting schema for Datsumi connection ${input.connectionId}`,
      }),
      invoke: async ({ input }) => {
        const { profile } = getAllowedProfile(input.connectionId);
        const tables = await connections.schema(profile.id);
        const filter = input.tableFilter?.trim().toLowerCase();
        const filtered = filter
          ? tables.filter(
              (t) =>
                t.name.toLowerCase().includes(filter) ||
                (t.schema?.toLowerCase().includes(filter) ?? false),
            )
          : tables;
        const summary = filtered.slice(0, 100).map((table) => ({
          schema: table.schema,
          name: table.name,
          kind: table.kind,
          columns: table.columns.map((col) => ({
            name: col.name,
            type: col.type,
            primaryKey: col.primaryKey ?? false,
            notNull: col.notNull ?? false,
          })),
          foreignKeys: table.foreignKeys.map((fk) => ({
            columns: fk.columns,
            target: fk.target,
            targetColumns: fk.targetColumns,
          })),
        }));
        return jsonToolResult({
          connection: profile.name,
          driver: profile.driverId,
          totalTables: filtered.length,
          truncated: filtered.length > 100,
          tables: summary,
        });
      },
    }),

    vscode.lm.registerTool<QueryInput>("datsumi_run_readonly_query", {
      prepareInvocation: ({ input }) => {
        const preview = input.sql.trim().slice(0, 400);
        return {
          invocationMessage: `Running read-only SQL query on connection ${input.connectionId}`,
          confirmationMessages: {
            title: "Run read-only SQL query via Datsumi?",
            message: new vscode.MarkdownString(
              `Connection ID: \`${input.connectionId}\`\n\n\`\`\`sql\n${preview}\n\`\`\``,
            ),
          },
        };
      },
      invoke: async ({ input }, token) => {
        const { profile, settings } = getAllowedProfile(input.connectionId);
        if (profile.family !== "relational") {
          throw new Error("Read-only SQL agent queries currently support relational connections.");
        }
        const safeSql = assertSafeReadOnlySql(input.sql);
        const result = await connections.execute(
          profile.id,
          { language: "sql", text: safeSql },
          token,
        );
        const maxRows = Math.min(input.maxRows ?? settings.maxRows, settings.maxRows, 200);
        return jsonToolResult({
          connection: profile.name,
          driver: profile.driverId,
          ...formatAgentQueryResult(result, maxRows),
        });
      },
    }),

    vscode.lm.registerTool<ExplainInput>("datsumi_explain_query", {
      prepareInvocation: ({ input }) => ({
        invocationMessage: `Explaining SQL query plan on connection ${input.connectionId}`,
        confirmationMessages: {
          title: "Run EXPLAIN query plan via Datsumi?",
          message: new vscode.MarkdownString(
            `Connection ID: \`${input.connectionId}\`\n\n\`\`\`sql\n${input.sql.trim().slice(0, 400)}\n\`\`\``,
          ),
        },
      }),
      invoke: async ({ input }, token) => {
        const { profile } = getAllowedProfile(input.connectionId);
        if (profile.family !== "relational") {
          throw new Error("EXPLAIN query plans are only available on relational connections.");
        }
        if (profile.driverId === "mssql" || profile.driverId === "oracle") {
          throw new Error("EXPLAIN query plans are not supported for this engine yet.");
        }
        const safeSql = assertSafeReadOnlySql(input.sql);
        const explainSql = /^\s*EXPLAIN\b/i.test(safeSql)
          ? safeSql
          : `${["sqlite", "libsql", "turso"].includes(profile.driverId) ? "EXPLAIN QUERY PLAN" : "EXPLAIN"} ${safeSql}`;
        const result = await connections.execute(
          profile.id,
          { language: "sql", text: explainSql },
          token,
        );
        return jsonToolResult({
          connection: profile.name,
          driver: profile.driverId,
          ...formatAgentQueryResult(result, 100),
        });
      },
    }),
  ];
}
