import { describe, expect, it } from "vitest";

import { parseDockerContainers, parseEnvConnections } from "./discovery";

describe("opt-in connection discovery", () => {
  it("parses supported database URLs and SQLite paths from .env files without leaking passwords in labels", () => {
    const env = [
      "# App config",
      "APP_URL=https://example.com",
      'DATABASE_URL="postgresql://alice:s3cr3t!@db.local:5432/appdb?sslmode=disable"',
      "export REDIS_URL=redis://:redispass@127.0.0.1:6379/1",
      "LOCAL_SQLITE=file:./prisma/dev.db",
      "CLICKHOUSE_URL=http://default:chpass@127.0.0.1:8123/analytics",
    ].join("\n");

    const found = parseEnvConnections(env, "/workspace/project/.env");
    expect(found).toHaveLength(4);

    expect(found[0]).toMatchObject({
      label: "DATABASE_URL",
      description: "postgres · db.local:5432/appdb",
      values: {
        driver: "postgres",
        mode: "fields",
        host: "db.local",
        port: "5432",
        database: "appdb",
        username: "alice",
        password: "s3cr3t!",
        tls: false,
      },
    });
    expect(found[0]!.label + found[0]!.description + found[0]!.detail).not.toContain("s3cr3t!");

    expect(found[1]).toMatchObject({
      label: "REDIS_URL",
      values: {
        driver: "redis",
        mode: "url",
        url: "redis://127.0.0.1:6379/1",
        password: "redispass",
        tls: false,
      },
    });

    expect(found[2]).toMatchObject({
      label: "LOCAL_SQLITE",
      values: {
        driver: "sqlite",
        path: "/workspace/project/prisma/dev.db",
      },
    });

    expect(found[3]).toMatchObject({
      label: "CLICKHOUSE_URL",
      values: {
        driver: "clickhouse",
        host: "127.0.0.1",
        port: "8123",
        database: "analytics",
        tls: false,
      },
    });
  });

  it("extracts reachable database containers from docker ps JSON output", () => {
    const ndjson = [
      JSON.stringify({
        Names: "app-postgres",
        Image: "postgres:17-alpine",
        Ports: "0.0.0.0:15432->5432/tcp, [::]:15432->5432/tcp",
        Status: "Up 2 hours",
      }),
      JSON.stringify({
        Names: "cache-redis",
        Image: "redis:7",
        Ports: "127.0.0.1:6379->6379/tcp",
        Status: "Up 2 hours",
      }),
      JSON.stringify({
        Names: "private-mysql",
        Image: "mysql:8",
        Ports: "3306/tcp",
        Status: "Up 2 hours",
      }),
      JSON.stringify({
        Names: "web-nginx",
        Image: "nginx:latest",
        Ports: "0.0.0.0:8080->80/tcp",
        Status: "Up 2 hours",
      }),
    ].join("\n");

    const found = parseDockerContainers(ndjson);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({
      label: "app-postgres",
      description: "postgres · localhost:15432",
      values: {
        driver: "postgres",
        mode: "fields",
        name: "app-postgres",
        host: "localhost",
        port: "15432",
        username: "postgres",
        database: "postgres",
        tls: false,
      },
    });
    expect(found[1]).toMatchObject({
      label: "cache-redis",
      description: "redis · localhost:6379",
      values: {
        driver: "redis",
        host: "localhost",
        port: "6379",
        database: "0",
        tls: false,
      },
    });
  });
});

it("ignores unrelated published ports on database containers", () => {
  expect(
    parseDockerContainers(
      JSON.stringify({ Image: "postgres:17", Ports: "0.0.0.0:9090->9090/tcp" }),
    ),
  ).toEqual([]);
});
