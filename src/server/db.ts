import sql, { type ConnectionPool } from "mssql";
import { loadEnv, type SqlEnv } from "./env";

let pool: Promise<ConnectionPool> | null = null;
let password = "";

export function sqlPassword(): string {
  return password;
}

export function connection(): Promise<ConnectionPool> {
  if (!pool) {
    const env = loadEnv();
    password = env.password;
    pool = openPool(env);
  }
  return pool;
}

let writer: Promise<ConnectionPool> | null = null;

/** Отделен пул с една връзка, за да може context_info да се нулира на същата сесия. */
export function writerConnection(): Promise<ConnectionPool> {
  if (!writer) {
    const env = loadEnv();
    password = env.password;
    writer = openPool(env, 1).catch((error: unknown) => {
      writer = null;
      throw error;
    });
  }
  return writer;
}

export async function closeWriter(): Promise<void> {
  const current = writer;
  writer = null;
  if (current) await (await current).close().catch(() => undefined);
}

async function openPool(env: SqlEnv, max = 4): Promise<ConnectionPool> {
  const opened = new sql.ConnectionPool({
    server: env.server,
    port: env.port,
    user: env.user,
    password: env.password,
    database: env.database,
    connectionTimeout: 20_000,
    requestTimeout: 60_000,
    options: {
      encrypt: true,
      trustServerCertificate: true,
      useUTC: true,
    },
    pool: { max, min: 0, idleTimeoutMillis: 30_000 },
  });
  await opened.connect();
  return opened;
}
