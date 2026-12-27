import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLkCreate } from "../lk-create";
import {
  AuthService,
  LOGIN_SQL,
  LOGIN_WINDOW_MS,
  MAX_CLIENT_FAILURES,
  MAX_OPERATOR_FAILURES,
  passwordMatches,
  SESSION_COOKIE,
  SESSION_OPERATOR_SQL,
  SESSION_TTL_SECONDS,
  sessionCookie,
  sessionSecret,
} from "./auth";

const FIXTURE_PASSWORD = "fixture-pw";

function setup() {
  let now = 1_800_000_000_000;
  const rows = new Map<number, Record<string, unknown>>([
    [7, { id: 7, ime: "Примерен", prl: ` ${FIXTURE_PASSWORD} ` }],
    [8, { id: 8, ime: "Без парола", prl: null }],
  ]);
  const auth = new AuthService(
    Buffer.from("test-secret"),
    async () => ({
      operators: async () => [...rows.values()],
      credentials: async (id) => rows.get(id),
      operator: async (id) => rows.get(id),
    }),
    () => now,
  );
  return { auth, rows, advance: (ms: number) => (now += ms) };
}

const cookie = (token: string) => `other=1; ${SESSION_COOKIE}=${token}`;

describe("operator login", () => {
  it("сравнява изрязаната парола и отказва празна", () => {
    assert.equal(passwordMatches(` ${FIXTURE_PASSWORD}`, `${FIXTURE_PASSWORD}  `), true);
    assert.equal(passwordMatches(FIXTURE_PASSWORD.toUpperCase(), FIXTURE_PASSWORD), false);
    assert.equal(passwordMatches("", null), false);
    assert.equal(passwordMatches("x", null), false);
    assert.equal(passwordMatches(" ", "  "), false);
  });

  it("връща само id и ime", async () => {
    const { auth } = setup();
    assert.deepEqual(await auth.operators(), [{ id: 7, ime: "Примерен" }, { id: 8, ime: "Без парола" }]);
    const result = await auth.login({ operatorId: 7, password: FIXTURE_PASSWORD }, "a");
    assert.deepEqual(result.operator, { id: 7, ime: "Примерен" });
    assert.ok(!JSON.stringify(result).includes(FIXTURE_PASSWORD));
    assert.ok(!Buffer.from(result.token.split(".")[0]!, "base64url").toString().includes(FIXTURE_PASSWORD));
    assert.deepEqual(await auth.current(cookie(result.token)), { id: 7, ime: "Примерен" });
    assert.match(LOGIN_SQL, /ISNULL\(dom\.\[out\], ''\) <> CHAR\(164\)[\s\S]*guard\.idopr = dom\.id/);
    assert.doesNotMatch(SESSION_OPERATOR_SQL, /prl/);
  });

  it("отказва грешна парола и непознат оператор", async () => {
    const { auth } = setup();
    await assert.rejects(auth.login({ operatorId: 7, password: "wrong" }, "a"), /Грешна парола/);
    await assert.rejects(auth.login({ operatorId: 8, password: "x" }, "a"), /Грешна парола/);
    await assert.rejects(auth.login({ operatorId: 99, password: "x" }, "a"), /Грешна парола/);
    await assert.rejects(auth.login({ operatorId: 7, password: "" }, "a"), /Въведете парола/);
  });

  it("ограничава неуспешните опити", async () => {
    const { auth, advance } = setup();
    for (let i = 0; i < MAX_OPERATOR_FAILURES; i += 1) {
      await assert.rejects(auth.login({ operatorId: 7, password: "wrong" }, `c${i}`), /Грешна парола/);
    }
    await assert.rejects(auth.login({ operatorId: 7, password: FIXTURE_PASSWORD }, "fresh"), /Твърде много/);
    advance(LOGIN_WINDOW_MS + 1);
    assert.equal((await auth.login({ operatorId: 7, password: FIXTURE_PASSWORD }, "fresh")).operator.id, 7);

    for (let i = 0; i < MAX_CLIENT_FAILURES; i += 1) {
      await assert.rejects(auth.login({ operatorId: 100 + i, password: "wrong" }, "same"), /Грешна парола/);
    }
    await assert.rejects(auth.login({ operatorId: 7, password: FIXTURE_PASSWORD }, "same"), /Твърде много/);
  });

  it("приема само подписана, неизтекла и неизлязла сесия", async () => {
    const { auth, rows, advance } = setup();
    const { token } = await auth.login({ operatorId: 7, password: FIXTURE_PASSWORD }, "a");
    assert.equal(auth.sessionOperatorId(cookie(token)), 7);
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), id: 8 })).toString("base64url");
    assert.equal(auth.sessionOperatorId(cookie(`${forged}.${signature}`)), null);
    assert.equal(auth.sessionOperatorId(undefined), null);
    rows.delete(7);
    assert.equal(await auth.current(cookie(token)), null);
    auth.logout(cookie(token));
    assert.equal(auth.sessionOperatorId(cookie(token)), null);

    rows.set(7, { id: 7, ime: "Примерен", prl: FIXTURE_PASSWORD });
    const second = await auth.login({ operatorId: 7, password: FIXTURE_PASSWORD }, "a");
    advance(SESSION_TTL_SECONDS * 1000);
    assert.equal(auth.sessionOperatorId(cookie(second.token)), null);
  });

  it("слага HttpOnly бисквитка и генерира ключ с предупреждение", () => {
    assert.match(sessionCookie("t", false), /HttpOnly; SameSite=Lax; Path=\//);
    assert.match(sessionCookie("t", true), /Secure$/);
    const warnings: string[] = [];
    assert.equal(sessionSecret("", (m) => warnings.push(m)).length, 32);
    assert.equal(warnings.length, 1);
    assert.equal(sessionSecret("given", (m) => warnings.push(m)).toString(), "given");
    assert.equal(warnings.length, 1);
  });

  it("ползва оператора от сесията за нова LK", () => {
    const body = { razpadId: 1, kol: 2, warehouseMatId: 3, warehouseCehId: 4, operatorId: 9, confirm: true };
    assert.equal(parseLkCreate(body, null, 7).operatorId, 7);
    assert.equal(parseLkCreate({ ...body, operatorId: "bad" }, null, 7).operatorId, 7);
    assert.equal(parseLkCreate(body, null, null).operatorId, 9);
  });
});
