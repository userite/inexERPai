import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import sql from "mssql";
import { LkCreateError, positiveInt, type Operator } from "../lk-create";
import { connection } from "./db";
import { optionalEnv } from "./env";
import { OPERATORS_SQL, type Row } from "./lk-create";

export const SESSION_COOKIE = "inex_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const MAX_OPERATOR_FAILURES = 5;
export const MAX_CLIENT_FAILURES = 20;

export const LOGIN_SQL = `
  SELECT dom.id, dom.ime, dom.prl
  FROM dom
  WHERE dom.id = @idopr
    AND ISNULL(dom.[out], '') <> CHAR(164)
    AND EXISTS (SELECT 1 FROM guard WHERE guard.idopr = dom.id)
`;

export const SESSION_OPERATOR_SQL = `
  SELECT dom.id, dom.ime
  FROM dom
  WHERE dom.id = @idopr
    AND ISNULL(dom.[out], '') <> CHAR(164)
    AND EXISTS (SELECT 1 FROM guard WHERE guard.idopr = dom.id)
`;

export type AuthStore = {
  operators(): Promise<Row[]>;
  credentials(id: number): Promise<Row | undefined>;
  operator(id: number): Promise<Row | undefined>;
};

type Session = { id: number; exp: number; sid: string };

function operatorOf(row: Row): Operator {
  return { id: Number(row.id), ime: row.ime == null ? "" : String(row.ime).trim() };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function passwordMatches(given: string, stored: unknown): boolean {
  const expected = stored == null ? "" : String(stored).trim();
  const actual = given.trim();
  const same = timingSafeEqual(digest(actual), digest(expected));
  return same && expected !== "" && actual !== "";
}

export function sessionSecret(configured: string, warn: (message: string) => void = console.warn): Buffer {
  if (configured.trim()) return Buffer.from(configured.trim(), "utf8");
  warn("INEX_SESSION_SECRET липсва. Генериран е временен ключ и сесиите ще изтекат при следващото пускане.");
  return randomBytes(32);
}

export class LoginLimiter {
  private readonly failures = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - LOGIN_WINDOW_MS;
    const list = (this.failures.get(key) ?? []).filter((time) => time > cutoff);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  /** Запазва опит предварително, за да не минат паралелни опити покрай ограничението. */
  begin(operatorId: number, client: string): (success: boolean) => void {
    const keys: Array<[string, number]> = [
      [`op:${operatorId}`, MAX_OPERATOR_FAILURES],
      [`ip:${client}`, MAX_CLIENT_FAILURES],
    ];
    for (const [key, limit] of keys) {
      if (this.recent(key).length >= limit) {
        throw new LkCreateError("Твърде много неуспешни опити за вход. Опитайте отново след няколко минути.", 429);
      }
    }
    if (this.failures.size > 5000) {
      for (const key of [...this.failures.keys()]) this.recent(key);
    }
    const time = this.now();
    for (const [key] of keys) this.failures.set(key, [...this.recent(key), time]);
    return (success) => {
      for (const [key] of keys) {
        const list = this.recent(key);
        const index = list.lastIndexOf(time);
        if (index >= 0) list.splice(index, 1);
      }
      if (success) this.failures.delete(`op:${operatorId}`);
    };
  }
}

export class AuthService {
  private readonly revoked = new Map<string, number>();
  private readonly limiter: LoginLimiter;

  constructor(
    private readonly secret: Buffer,
    private readonly store: () => Promise<AuthStore>,
    private readonly now: () => number = Date.now,
  ) {
    this.limiter = new LoginLimiter(now);
  }

  async operators(): Promise<Operator[]> {
    return (await (await this.store()).operators()).map(operatorOf);
  }

  async login(body: unknown, client: string): Promise<{ operator: Operator; token: string }> {
    if (body == null || typeof body !== "object" || Array.isArray(body)) {
      throw new LkCreateError("Очаква се JSON обект.");
    }
    const data = body as Record<string, unknown>;
    const operatorId = positiveInt(data.operatorId, "Оператор");
    if (typeof data.password !== "string" || !data.password.trim()) {
      throw new LkCreateError("Въведете парола.");
    }
    const release = this.limiter.begin(operatorId, client);
    let row: Row | undefined;
    try {
      row = await (await this.store()).credentials(operatorId);
    } catch {
      release(false);
      throw new LkCreateError("Входът не може да бъде проверен в момента.", 503);
    }
    const ok = passwordMatches(data.password, row?.prl);
    if (!row || !ok) throw new LkCreateError("Грешна парола!", 401);
    release(true);
    const session: Session = {
      id: operatorId,
      exp: Math.floor(this.now() / 1000) + SESSION_TTL_SECONDS,
      sid: randomBytes(12).toString("base64url"),
    };
    return { operator: operatorOf(row), token: this.sign(session) };
  }

  sessionOperatorId(cookieHeader: string | undefined): number | null {
    return this.read(cookieHeader)?.id ?? null;
  }

  async current(cookieHeader: string | undefined): Promise<Operator | null> {
    const id = this.sessionOperatorId(cookieHeader);
    if (id == null) return null;
    const row = await (await this.store()).operator(id);
    return row ? operatorOf(row) : null;
  }

  logout(cookieHeader: string | undefined): void {
    const nowSeconds = Math.floor(this.now() / 1000);
    for (const [sid, exp] of this.revoked) if (exp <= nowSeconds) this.revoked.delete(sid);
    const session = this.read(cookieHeader);
    if (session) this.revoked.set(session.sid, session.exp);
  }

  private mac(payload: string): Buffer {
    return createHmac("sha256", this.secret).update(payload).digest();
  }

  private sign(session: Session): string {
    const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
    return `${payload}.${this.mac(payload).toString("base64url")}`;
  }

  private read(cookieHeader: string | undefined): Session | null {
    const token = cookieValue(cookieHeader, SESSION_COOKIE);
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payload, signature] = parts as [string, string];
    const given = Buffer.from(signature, "base64url");
    const expected = this.mac(payload);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Session;
      if (!Number.isInteger(session.id) || session.id <= 0 || typeof session.sid !== "string") return null;
      if (!(session.exp > Math.floor(this.now() / 1000)) || this.revoked.has(session.sid)) return null;
      return session;
    } catch {
      return null;
    }
  }
}

function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`;
}

export function clearedCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

async function sqlAuthStore(): Promise<AuthStore> {
  const pool = await connection();
  const one = async (text: string, id: number) =>
    ((await pool.request().input("idopr", sql.Int, id).query(text)).recordset[0] as Row | undefined);
  return {
    operators: async () => (await pool.request().query(OPERATORS_SQL)).recordset as Row[],
    credentials: (id) => one(LOGIN_SQL, id),
    operator: (id) => one(SESSION_OPERATOR_SQL, id),
  };
}

export function createAuthService(): AuthService {
  return new AuthService(sessionSecret(optionalEnv("INEX_SESSION_SECRET")), sqlAuthStore);
}
