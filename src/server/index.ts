import { createServer } from "node:http";
import { publicError } from "./env";
import { sqlPassword } from "./db";
import { listWorkshops, loadWorkshop } from "./load";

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
    send(res, 500, { error: publicError(error, sqlPassword()) });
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
