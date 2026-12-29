import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { loadEnv } from "./env";

const KEYS = [
  "INEX_SQL_SERVER",
  "INEX_SQL_PORT",
  "INEX_SQL_DATABASE",
  "INEX_SQL_USER",
  "INEX_SQL_PASSWORD",
] as const;

const saved = new Map<string, string | undefined>();

function stashEnv(): void {
  for (const key of KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
}

afterEach(() => {
  for (const key of KEYS) {
    const previous = saved.get(key);
    if (previous == null) delete process.env[key];
    else process.env[key] = previous;
  }
});

describe("loadEnv", () => {
  it("чете INEX_SQL_* от средата без файл .env", () => {
    stashEnv();
    process.env.INEX_SQL_SERVER = "sql.example";
    process.env.INEX_SQL_PORT = "1433";
    process.env.INEX_SQL_DATABASE = "erp";
    process.env.INEX_SQL_USER = "reader";
    process.env.INEX_SQL_PASSWORD = "secret-from-env";

    const env = loadEnv(join(tmpdir(), "inexerpai-missing.env"));
    assert.equal(env.server, "sql.example");
    assert.equal(env.port, 1433);
    assert.equal(env.database, "erp");
    assert.equal(env.user, "reader");
    assert.equal(env.password, "secret-from-env");
  });

  it("чете локален .env, когато средата е празна", () => {
    stashEnv();
    const dir = mkdtempSync(join(tmpdir(), "inexerpai-env-"));
    const file = join(dir, ".env");
    writeFileSync(
      file,
      [
        "INEX_SQL_SERVER=local-sql",
        "INEX_SQL_PORT=14333",
        "INEX_SQL_DATABASE=local-db",
        "INEX_SQL_USER=local-user",
        "INEX_SQL_PASSWORD=local-pass",
        "",
      ].join("\n"),
    );

    const env = loadEnv(file);
    assert.equal(env.server, "local-sql");
    assert.equal(env.port, 14333);
    assert.equal(env.database, "local-db");
    assert.equal(env.user, "local-user");
    assert.equal(env.password, "local-pass");
  });

  it("средата има предимство пред локалния .env", () => {
    stashEnv();
    const dir = mkdtempSync(join(tmpdir(), "inexerpai-env-"));
    const file = join(dir, ".env");
    writeFileSync(
      file,
      [
        "INEX_SQL_SERVER=file-sql",
        "INEX_SQL_PORT=1433",
        "INEX_SQL_DATABASE=file-db",
        "INEX_SQL_USER=file-user",
        "INEX_SQL_PASSWORD=file-pass",
        "",
      ].join("\n"),
    );
    process.env.INEX_SQL_SERVER = "env-sql";
    process.env.INEX_SQL_PORT = "14333";
    process.env.INEX_SQL_DATABASE = "env-db";
    process.env.INEX_SQL_USER = "env-user";
    process.env.INEX_SQL_PASSWORD = "env-pass";

    const env = loadEnv(file);
    assert.equal(env.server, "env-sql");
    assert.equal(env.port, 14333);
    assert.equal(env.password, "env-pass");
  });
});
