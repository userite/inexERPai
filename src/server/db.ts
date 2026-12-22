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

async function openPool(env: SqlEnv): Promise<ConnectionPool> {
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
    pool: { max: 4, min: 0, idleTimeoutMillis: 30_000 },
  });
  await opened.connect();
  return opened;
}
