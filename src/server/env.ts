import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type SqlEnv = {
  server: string;
  port: number;
  database: string;
  user: string;
  password: string;
};

const REQUIRED = [
  "INEX_SQL_SERVER",
  "INEX_SQL_PORT",
  "INEX_SQL_DATABASE",
  "INEX_SQL_USER",
  "INEX_SQL_PASSWORD",
] as const;

function parseEnvFile(file: string): Map<string, string> {
  const values = new Map<string, string>();
  if (!existsSync(file)) return values;
  const text = readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    values.set(line.slice(0, index).trim(), line.slice(index + 1).trim());
  }
  return values;
}

function readValue(name: string, fileValues: Map<string, string>): string {
  const fromProcess = process.env[name];
  if (fromProcess != null && fromProcess.trim() !== "") return fromProcess.trim();
  return fileValues.get(name) ?? "";
}

export function loadEnv(file = resolve(process.cwd(), ".env")): SqlEnv {
  const fileValues = parseEnvFile(file);
  const port = Number(readValue("INEX_SQL_PORT", fileValues));
  const env = {
    server: readValue("INEX_SQL_SERVER", fileValues),
    port,
    database: readValue("INEX_SQL_DATABASE", fileValues),
    user: readValue("INEX_SQL_USER", fileValues),
    password: readValue("INEX_SQL_PASSWORD", fileValues),
  };
  if (!env.server || !env.database || !env.user || !env.password || !Number.isInteger(port)) {
    throw new Error(`Липсват ${REQUIRED.join(", ")}.`);
  }
  return env;
}

export function optionalEnv(name: string, file = resolve(process.cwd(), ".env")): string {
  return readValue(name, parseEnvFile(file));
}

export function publicError(error: unknown, password: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const safe = password ? message.replaceAll(password, "***") : message;
  return safe || "Грешка при четене от базата.";
}
