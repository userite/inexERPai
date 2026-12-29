import { createServer } from "node:http";
import { publicError } from "./env";
import { sqlPassword } from "./db";
import { loadBreakdown } from "./breakdown";
import { listWorkshops, loadWorkshop } from "./load";
import { recalculateResurs } from "./recalc";
import { LkCreateError, positiveInt } from "../lk-create";
import { LkResursError } from "../lk-resurs";
import { createLk, lkDefaults } from "./lk-create";
import { createZgp, zgpDefaults } from "./zgp-create";
import { clearedCookie, createAuthService, sessionCookie } from "./auth";

const auth = createAuthService();

const port = Number(process.env.SCHEDULE_PORT || 3001);
const host = process.env.SCHEDULE_HOST || "127.0.0.1";

const server = createServer((req, res) => {
  void handle(req, res);
});

async function handle(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
): Promise<void> {
  try {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/api/workshops") {
      send(res, 200, await listWorkshops());
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/lk/defaults") {
      const razpadId = positiveInt(url.searchParams.get("razpadId"), "razpad.id");
      send(res, 200, await lkDefaults(razpadId));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/lk") {
      const body = await readJson(req);
      send(res, 201, await createLk(body, auth.sessionOperatorId(req.headers.cookie)));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/zgp/defaults") {
      const razpadId = positiveInt(url.searchParams.get("razpadId"), "razpad.id");
      send(res, 200, await zgpDefaults(razpadId));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/zgp") {
      const body = await readJson(req);
      send(res, 201, await createZgp(body, auth.sessionOperatorId(req.headers.cookie)));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/auth/operators") {
      send(res, 200, await auth.operators());
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/auth/session") {
      const operator = await auth.current(req.headers.cookie);
      if (!operator && auth.sessionOperatorId(req.headers.cookie) != null) {
        auth.logout(req.headers.cookie);
        res.setHeader("Set-Cookie", clearedCookie(isSecure(req)));
      }
      send(res, 200, { operator });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const { operator, token } = await auth.login(await readJson(req), clientAddress(req));
      auth.logout(req.headers.cookie);
      res.setHeader("Set-Cookie", sessionCookie(token, isSecure(req)));
      send(res, 200, { operator });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      auth.logout(req.headers.cookie);
      res.setHeader("Set-Cookie", clearedCookie(isSecure(req)));
      send(res, 200, { operator: null });
      return;
    }
    // GET само чете. Записът в razpad.resurs е само POST /api/workshops/recalculate.
    if (req.method === "POST" && url.pathname === "/api/workshops/recalculate") {
      send(res, 200, await recalculateResurs());
      return;
    }
    const breakdown = /^\/api\/workshops\/(\d+)\/breakdown$/.exec(url.pathname);
    if (req.method === "GET" && breakdown) {
      send(res, 200, await loadBreakdown(Number(breakdown[1])));
      return;
    }
    const match = /^\/api\/workshops\/(\d+)$/.exec(url.pathname);
    if (req.method === "GET" && match) {
      const view = await loadWorkshop(Number(match[1]));
      if (!view) {
        send(res, 404, { error: "Няма такова звено." });
        return;
      }
      send(res, 200, view);
      return;
    }
    send(res, 404, { error: "Няма такъв адрес." });
  } catch (error) {
    const status = error instanceof LkCreateError ? error.status : error instanceof LkResursError ? 409 : 500;
    send(res, status, { error: publicError(error, sqlPassword()) });
  }
}

function isSecure(req: import("node:http").IncomingMessage): boolean {
  return String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https";
}

function clientAddress(req: import("node:http").IncomingMessage): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}

async function readJson(req: import("node:http").IncomingMessage): Promise<unknown> {
  const type = req.headers["content-type"] ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new LkCreateError("Очаква се Content-Type: application/json.", 415);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) throw new LkCreateError("Заявката е твърде голяма.", 413);
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new LkCreateError("Невалиден JSON.");
  }
}

function send(res: import("node:http").ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(json);
}

if (!Number.isInteger(port) || port <= 0) {
  throw new Error("SCHEDULE_PORT трябва да е цяло число.");
}

server.listen(port, host, () => {
  console.log(`API http://${host}:${port}`);
});
