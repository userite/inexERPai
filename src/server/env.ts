import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type SqlEnv = {
  server: string;
  port: number;
  database: string;
  user: string;
  password: string;
};

export function loadEnv(file = resolve(process.cwd(), ".env")): SqlEnv {
  const text = readFileSync(file, "utf8");
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    values.set(line.slice(0, index).trim(), line.slice(index + 1).trim());
  }
  const port = Number(values.get("INEX_SQL_PORT"));
  const env = {
    server: values.get("INEX_SQL_SERVER") ?? "",
    port,
    database: values.get("INEX_SQL_DATABASE") ?? "",
    user: values.get("INEX_SQL_USER") ?? "",
    password: values.get("INEX_SQL_PASSWORD") ?? "",
  };
  if (!env.server || !env.database || !env.user || !env.password || !Number.isInteger(port)) {
    throw new Error("Липсват INEX_SQL_SERVER, INEX_SQL_PORT, INEX_SQL_DATABASE, INEX_SQL_USER или INEX_SQL_PASSWORD.");
  }
  return env;
}

export function publicError(error: unknown, password: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const safe = password ? message.replaceAll(password, "***") : message;
  return safe || "Грешка при четене от базата.";
}
