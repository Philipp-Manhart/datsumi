import { execFile } from "node:child_process";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";

import { parseRemoteConfiguration } from "@datsumi/driver-sql/configuration";
import type { ConnectionFormValues } from "@datsumi/protocol";

import { parseConnectionUrl } from "./connectionUrls";

const execFileAsync = promisify(execFile);

export interface DiscoveredConnection {
  label: string;
  description: string;
  detail: string;
  values: Partial<ConnectionFormValues>;
}

const DB_URL_SCHEMES = new Set([
  "postgres:",
  "postgresql:",
  "mysql:",
  "mariadb:",
  "mssql:",
  "sqlserver:",
  "oracle:",
  "clickhouse:",
  "mongodb:",
  "mongodb+srv:",
  "redis:",
  "rediss:",
  "libsql:",
]);

function unquoteEnvValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  const commentIndex = trimmed.search(/\s+#/);
  return (commentIndex >= 0 ? trimmed.slice(0, commentIndex) : trimmed).trim();
}

function parseSqliteEnvPath(value: string, envFilePath?: string): string | undefined {
  let target: string | undefined;
  if (/^file:/i.test(value)) {
    target = value.slice(5).split("?")[0];
  } else if (/^sqlite:/i.test(value)) {
    target = value.slice(7).replace(/^\/\//, "").split("?")[0];
  }
  if (!target || target === ":memory:") return undefined;
  if (!/\.(sqlite|sqlite3|db|db3)$/i.test(target)) return undefined;
  if (isAbsolute(target)) return target;
  return envFilePath ? resolve(dirname(envFilePath), target) : target;
}

export function parseEnvConnections(content: string, envFilePath?: string): DiscoveredConnection[] {
  const results: DiscoveredConnection[] = [];
  const seen = new Set<string>();
  const sourceName = envFilePath ? basename(envFilePath) : ".env";

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (!match) continue;
    const key = match[1]!;
    const value = unquoteEnvValue(match[2]!);
    if (!value) continue;

    const sqlitePath = parseSqliteEnvPath(value, envFilePath);
    if (sqlitePath) {
      const dedupeKey = `sqlite:${sqlitePath}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      results.push({
        label: key,
        description: `SQLite · ${basename(sqlitePath)}`,
        detail: `From ${sourceName}`,
        values: {
          driver: "sqlite",
          name: basename(sqlitePath),
          path: sqlitePath,
          create: false,
          readOnly: false,
        },
      });
      continue;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(value);
    } catch {
      continue;
    }

    const scheme = parsedUrl.protocol.toLowerCase();
    const isClickhouseHttp = (scheme === "http:" || scheme === "https:") && /clickhouse/i.test(key);
    if (!DB_URL_SCHEMES.has(scheme) && !isClickhouseHttp) continue;

    if (scheme === "libsql:") {
      try {
        const config = parseRemoteConfiguration({ endpoint: value, readOnly: false });
        const dedupeKey = `libsql:${config.endpoint}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        results.push({
          label: key,
          description: `libSQL · ${config.host}`,
          detail: `From ${sourceName}`,
          values: {
            driver: "libsql",
            mode: "url",
            name: `${key} · ${config.host}`,
            url: config.endpoint ?? value,
            password: "",
            tls: true,
          },
        });
      } catch {
        /* Ignore unsupported remote URLs. */
      }
      continue;
    }

    try {
      const setup = parseConnectionUrl(value);
      const isNoSql = setup.driver === "mongodb" || setup.driver === "redis";
      const cfg = setup.configuration;
      const summary = isNoSql
        ? `${setup.driver} · ${parsedUrl.hostname}${parsedUrl.port ? `:${parsedUrl.port}` : ""}`
        : `${setup.driver} · ${"host" in cfg ? cfg.host : parsedUrl.hostname}${"port" in cfg ? `:${cfg.port}` : ""}${"database" in cfg && cfg.database ? `/${cfg.database}` : ""}`;
      const dedupeKey = `${key}:${summary}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const safeEndpoint = (() => {
        const clean = new URL(value);
        clean.username = "";
        clean.password = "";
        return clean.toString();
      })();

      results.push({
        label: key,
        description: summary,
        detail: `From ${sourceName}${setup.password ? " (includes password)" : ""}`,
        values: isNoSql
          ? {
              driver: setup.driver,
              mode: "url",
              name: setup.name,
              url: safeEndpoint,
              username: "username" in cfg ? String(cfg.username ?? "") : "",
              password: setup.password ?? "",
              tls:
                setup.driver === "redis"
                  ? scheme === "rediss:"
                  : scheme === "mongodb+srv:" || parsedUrl.searchParams.get("tls") !== "false",
            }
          : {
              driver: setup.driver,
              mode: "fields",
              name: setup.name,
              url: safeEndpoint,
              host: "host" in cfg ? cfg.host : "localhost",
              port: "port" in cfg ? String(cfg.port) : "",
              database: "database" in cfg ? cfg.database : "",
              username: "username" in cfg ? cfg.username : "",
              password: setup.password ?? "",
              tls: "tls" in cfg ? cfg.tls !== "disable" : true,
            },
      });
    } catch {
      /* Ignore URLs with unsupported options or malformed ports. */
    }
  }

  return results;
}

interface DockerRule {
  pattern: RegExp;
  driver: ConnectionFormValues["driver"];
  containerPort: number;
  username: string;
  database: string;
}

const DOCKER_RULES: readonly DockerRule[] = [
  {
    pattern: /(?:^|\/)(?:postgres|postgis|timescaledb|pgvector)/i,
    driver: "postgres",
    containerPort: 5432,
    username: "postgres",
    database: "postgres",
  },
  {
    pattern: /(?:^|\/)mariadb/i,
    driver: "mariadb",
    containerPort: 3306,
    username: "root",
    database: "",
  },
  {
    pattern: /(?:^|\/)mysql/i,
    driver: "mysql",
    containerPort: 3306,
    username: "root",
    database: "",
  },
  {
    pattern: /(?:^|\/)(?:mssql|sql-server)/i,
    driver: "mssql",
    containerPort: 1433,
    username: "sa",
    database: "master",
  },
  {
    pattern: /(?:^|\/)oracle/i,
    driver: "oracle",
    containerPort: 1521,
    username: "system",
    database: "FREEPDB1",
  },
  {
    pattern: /(?:^|\/)clickhouse/i,
    driver: "clickhouse",
    containerPort: 8123,
    username: "default",
    database: "default",
  },
  {
    pattern: /(?:^|\/)mongo(?:db)?(?:[:/]|$)/i,
    driver: "mongodb",
    containerPort: 27017,
    username: "",
    database: "",
  },
  {
    pattern: /(?:^|\/)(?:redis|valkey|dragonfly)/i,
    driver: "redis",
    containerPort: 6379,
    username: "",
    database: "0",
  },
];

function extractHostPort(portsText: string, expectedContainerPort: number): string | undefined {
  let fallback: string | undefined;
  for (const part of portsText.split(",")) {
    const match = /(?:[\d.]+|\[[^\]]+\]):(\d+)->(\d+)\/tcp/i.exec(part.trim());
    if (!match) continue;
    const hostPort = match[1]!;
    const containerPort = Number(match[2]);
    if (containerPort === expectedContainerPort) return hostPort;
    fallback ??= hostPort;
  }
  return fallback;
}

export function parseDockerContainers(ndjson: string): DiscoveredConnection[] {
  const results: DiscoveredConnection[] = [];
  for (const rawLine of ndjson.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const record = parsed as Record<string, unknown>;
    const image = typeof record.Image === "string" ? record.Image : "";
    const rule = DOCKER_RULES.find((candidate) => candidate.pattern.test(image));
    if (!rule) continue;
    const ports = typeof record.Ports === "string" ? record.Ports : "";
    const port = extractHostPort(ports, rule.containerPort);
    if (!port) continue;
    const rawName = typeof record.Names === "string" ? record.Names : image;
    const name = rawName.replace(/^\//, "");
    const status = typeof record.Status === "string" ? record.Status : "";
    results.push({
      label: name,
      description: `${rule.driver} · localhost:${port}`,
      detail: `${image}${status ? ` (${status})` : ""}`,
      values: {
        driver: rule.driver,
        mode: "fields",
        name,
        host: "localhost",
        port,
        username: rule.username,
        database: rule.database,
        password: "",
        tls: false,
      },
    });
  }
  return results;
}

export async function discoverDockerContainers(): Promise<DiscoveredConnection[]> {
  try {
    const { stdout } = await execFileAsync("docker", ["ps", "--format", "{{json .}}"], {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    });
    return parseDockerContainers(stdout);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/ENOENT|not found/i.test(message)) {
      throw new Error("Docker CLI was not found on PATH.", { cause: error });
    }
    throw new Error("Could not list running Docker containers. Check that Docker is running.", {
      cause: error,
    });
  }
}
