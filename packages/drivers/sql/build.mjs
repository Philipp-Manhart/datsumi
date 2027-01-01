/* oxlint-disable no-await-in-loop -- Build and collect each artifact and its dependency notices deterministically. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { writeLicenses } from "../../../scripts/licenses.mjs";
import { duckDbNativePlugin } from "../duckdb/build.mjs";
const root = fileURLToPath(new URL("../../../", import.meta.url));
const out = new URL("../../../dist/drivers/", import.meta.url);
await mkdir(out, { recursive: true });
const sqlRequire = createRequire(new URL("./package.json", import.meta.url));
const tediousRequire = createRequire(sqlRequire.resolve("tedious"));
const blBufferList = tediousRequire.resolve("bl/BufferList");
const catalog = [];
const driverAliases = {
  // SQL Server worker uses Tedious with authentication.type fixed to "default" and BufferList only.
  mssql: {
    "@azure/identity": "./packages/drivers/sql/src/unsupportedAzureAuth.ts",
    "@azure/core-auth": "./packages/drivers/sql/src/unsupportedAzureAuth.ts",
    "js-md4": "./packages/drivers/sql/src/stubs/js-md4.cjs",
    bl: blBufferList,
  },
  // PostgreSQL worker uses a single Client on Node with explicit fields and no ~/.pgpass fallback.
  postgres: {
    pgpass: "./packages/drivers/sql/src/stubs/pgpass.cjs",
    "pg-pool": "./packages/drivers/sql/src/stubs/pg-pool.cjs",
    "pg-cloudflare": "./packages/drivers/sql/src/stubs/pg-unused.cjs",
    "pg-connection-string": "./packages/drivers/sql/src/stubs/pg-unused.cjs",
  },
  // MySQL/MariaDB workers always pass explicit TLS objects, never mysql2's "Amazon RDS" profile.
  mysql: {
    "aws-ssl-profiles": "./packages/drivers/sql/src/stubs/aws-ssl-profiles.cjs",
  },
  mariadb: {
    "aws-ssl-profiles": "./packages/drivers/sql/src/stubs/aws-ssl-profiles.cjs",
  },
  // libSQL worker uses @libsql/client/http (HTTP-only); omit unused WebSocket transport.
  libsql: {
    "@libsql/isomorphic-ws": "./packages/drivers/sql/src/stubs/isomorphic-ws.ts",
  },
};
for (const id of [
  "postgres",
  "mysql",
  "mariadb",
  "mssql",
  "clickhouse",
  "oracle",
  "libsql",
  "turso",
  "mongodb",
  "redis",
  "duckdb",
]) {
  const file = `${id}.cjs`;
  const result = await build({
    absWorkingDir: root,
    entryPoints: [
      `packages/drivers/${id === "duckdb" ? "duckdb" : id === "mongodb" || id === "redis" ? "nosql" : "sql"}/src/entry-${id}.ts`,
    ],
    outfile: fileURLToPath(new URL(file, out)),
    plugins: id === "duckdb" ? [duckDbNativePlugin] : [],
    alias: driverAliases[id] ?? {},
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    minify: true,
    legalComments: "eof",
    metafile: true,
  });
  const bytes = await readFile(new URL(file, out));
  catalog.push({
    id,
    file,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.byteLength,
    nodeMajor: 22,
  });
  await writeLicenses(Object.keys(result.metafile.inputs), fileURLToPath(new URL(id, out)), root);
}
await writeFile(new URL("catalog.json", out), JSON.stringify(catalog, null, 2) + "\n");
console.log(
  catalog.map((item) => `${item.id}: ${(item.bytes / 1024 / 1024).toFixed(2)} MiB`).join("\n"),
);
