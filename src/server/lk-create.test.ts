import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createdFromRecordsets, defaultKol, envOperatorId, initialOperator, isZeroKol, parseLkCreate, stockWarning } from "../lk-create";
import {
  CHECK_CREATED_SQL,
  CHILDREN_SQL,
  CREATE_SQL,
  LkCreateGate,
  loadLkDefaults,
  LAST_ID_SQL,
  LOCK_SQL,
  MATERIAL_DEFAULT_SQL,
  OPERATOR_SQL,
  OPERATORS_SQL,
  ROW_SQL,
  TXT_SQL,
  WAREHOUSE_BY_ID_SQL,
  WAREHOUSES_SQL,
  writeLk,
  writeLkAndRecalc,
  type LkStore,
  type Row,
  type Session,
} from "./lk-create";
import { ROW_COMPONENTS_SQL, ROW_RESURS_SQL, ROW_RESURS_UPDATE_SQL } from "./recalc";

const body = { razpadId: 501, kol: 12, warehouseMatId: 9, warehouseCehId: 20, operatorId: 7, confirm: true };

function fakeStore(overrides: Map<string, Row[] | Error> = new Map(), serverAborted = false) {
  const log: string[] = [];
  const calls = new Map<string, Record<string, number | null>>();
  const data = new Map<string, Row[] | Error>([
    [ROW_SQL, [{ id: 501, idgnm: 88, resurs: 12, nod: "1200", nop: 1, cehId: 20 }]],
    [ROW_RESURS_SQL, [{ id: 501, vid: "D", pril: 44, spril: 1, lk: 12 }]],
    [ROW_COMPONENTS_SQL, [{ id: 502, idgnm: 5009605, pril: 1, nal: 332 }]],
    [CHILDREN_SQL, [{ children: 3 }]],
    [WAREHOUSES_SQL, [{ id: 9, kod: "09", ime: "Материали" }, { id: 20, kod: "20", ime: "Цех" }]],
    [MATERIAL_DEFAULT_SQL, [{ id: 9, kod: "09", ime: "Материали" }]],
    [WAREHOUSE_BY_ID_SQL, [{ id: 20, kod: "20", ime: "Цех" }]],
    [OPERATORS_SQL, [{ id: 7, ime: "Оператор", par: "secret" }]],
    [OPERATOR_SQL, [{ id: 7 }]],
    [LOCK_SQL, [{ lockResult: 0 }]],
    [LAST_ID_SQL, [{ lastId: 900 }]],
    [CREATE_SQL, [{ id: 901, nod: 41 }]],
    [CHECK_CREATED_SQL, [{ id: 901 }]],
    [TXT_SQL, []],
    ...overrides,
  ]);
  const session = (prefix: string): Session => ({
    async query(text, params = {}) {
      log.push(`${prefix}:${text}`);
      calls.set(text, params);
      const rows = data.get(text);
      if (rows instanceof Error) throw rows;
      return { recordset: rows ?? [], recordsets: [rows ?? []] };
    },
    async batch(text) {
      log.push(`${prefix}:${text}`);
    },
  });
  const store: LkStore = {
    read: session("read"),
    async begin() {
      log.push("begin");
      return {
        ...session("tx"),
        commit: async () => void log.push("commit"),
        rollback: async () => {
          log.push("rollback");
          if (serverAborted) throw Object.assign(new Error("Transaction has been aborted."), { code: "EABORT" });
        },
        resetAfterAbort: async () => void log.push("reset-after-abort"),
      };
    },
  };
  return { store, log, calls };
}

describe("LK input", () => {
  it("смята количеството по подразбиране и предупреждението", () => {
    assert.equal(defaultKol(32), 32);
    assert.equal(defaultKol(0), 0);
    assert.equal(defaultKol(null), null);
    assert.equal(isZeroKol("0"), true);
    assert.equal(isZeroKol(""), false);
    assert.equal(isZeroKol("5"), false);
    assert.equal(stockWarning(0), true);
    assert.equal(stockWarning(-3), true);
    assert.equal(stockWarning(null), true);
    assert.equal(stockWarning(5), false);
  });

  it("предпочита запомнения оператор и после подразбирането", () => {
    const operators = [{ id: 7, ime: "А" }, { id: 8, ime: "Б" }];
    assert.equal(initialOperator("8", operators, 7), 8);
    assert.equal(initialOperator("99", operators, 7), 7);
    assert.equal(initialOperator(null, operators, 7), 7);
    assert.equal(initialOperator(null, operators, null), null);
  });

  it("иска потвърждение, цяло количество, складове и оператор", () => {
    assert.throws(() => parseLkCreate({ ...body, confirm: false }, null), /confirm/);
    assert.throws(() => parseLkCreate({ ...body, kol: 1.5 }, null), /Количество/);
    assert.throws(() => parseLkCreate({ ...body, kol: 0 }, null), /Количество/);
    assert.throws(() => parseLkCreate({ ...body, warehouseMatId: null }, null), /Склад Материали/);
    assert.throws(() => parseLkCreate({ ...body, warehouseCehId: "" }, null), /Цех/);
    assert.throws(() => parseLkCreate({ ...body, operatorId: null }, null), /Операторът е задължителен/);
    assert.equal(parseLkCreate({ ...body, operatorId: undefined }, 7).operatorId, 7);
    assert.equal(envOperatorId(""), null);
    assert.equal(envOperatorId("7"), 7);
    assert.throws(() => envOperatorId("abc"), /INEX_LK_OPERATOR_ID/);
  });

  it("намира id и nod в последния резултат", () => {
    assert.deepEqual(createdFromRecordsets([[{ other: 1 }], [{ id: 5, nod: 6 }]]), { id: 5, nod: "6" });
    assert.throws(() => createdFromRecordsets([[{ id: null, nod: 6 }]]), /не върна/);
    assert.throws(() => createdFromRecordsets([]), /не върна/);
  });
});

describe("LK server", () => {
  it("зарежда подразбиранията само с четене", async () => {
    const { store, log } = fakeStore();
    const defaults = await loadLkDefaults(store, 501, 7);
    assert.equal(defaults.kol, 12);
    assert.equal(defaults.maxKol, 12);
    assert.equal(defaults.stockWarning, false);
    assert.equal(defaults.warehouseMatId, 9);
    assert.equal(defaults.warehouseCehId, 20);
    assert.equal(defaults.operatorId, 7);
    assert.deepEqual(defaults.operators, [{ id: 7, ime: "Оператор" }]);
    assert.ok(log.every((entry) => entry.startsWith("read:")));
    assert.equal((await loadLkDefaults(store, 501, null)).operatorId, null);
    assert.equal((await loadLkDefaults(store, 501, 99)).operatorId, null);
  });

  it("взима количеството от razpad.resurs и предупреждава за LK без редове", async () => {
    const { store, log } = fakeStore(new Map<string, Row[] | Error>([
      [ROW_SQL, [{ id: 501, idgnm: 88, resurs: null, nod: "1200", nop: 1, cehId: 20 }]],
      [CHILDREN_SQL, [{ children: 0 }]],
    ]));
    const defaults = await loadLkDefaults(store, 501, null);
    assert.equal(defaults.kol, null);
    assert.equal(defaults.maxKol, 32);
    assert.equal(defaults.stockWarning, false);
    assert.ok(log.every((entry) => entry.startsWith("read:")));
    assert.doesNotMatch(ROW_COMPONENTS_SQL, /f_bottom|vid/);
    assert.match(ROW_COMPONENTS_SQL, /WHERE c\.idfat = @id/);
    assert.match(ROW_SQL, /r\.resurs/);
    const zero = fakeStore(new Map([[ROW_SQL, [{ id: 501, idgnm: 88, resurs: 0, nod: "1200", nop: 1, cehId: 20 }]]]));
    const zeroDefaults = await loadLkDefaults(zero.store, 501, null);
    assert.equal(zeroDefaults.kol, 0);
    assert.equal(zeroDefaults.maxKol, 0);
    assert.equal(zeroDefaults.stockWarning, true);
    const broken = fakeStore(new Map<string, Row[] | Error>([
      [ROW_SQL, [{ id: 501, idgnm: 88, resurs: null, nod: "1200", nop: 1, cehId: 20 }]],
      [ROW_COMPONENTS_SQL, [{ id: 502, idgnm: 1, pril: 1, nal: null }]],
    ]));
    assert.equal((await loadLkDefaults(broken.store, 501, null)).maxKol, null);
    assert.equal(defaults.eligibleChildren, 0);
    assert.equal(defaults.noLinesWarning, true);
    assert.equal((await loadLkDefaults(fakeStore().store, 501, null)).noLinesWarning, false);
    assert.match(CHILDREN_SQL, /r\.f_virtual IS NULL/);
    assert.match(CHILDREN_SQL, /r\.vid <> 'I'/);
    assert.match(CHILDREN_SQL, /r\.idvip <> .*work_vip.*'SE'/);
    assert.match(CHILDREN_SQL, /'1\.2\.6'/);
    assert.match(CHILDREN_SQL, /'3\.2'/);
  });

  it("чете само id и ime на активни оператори с guard", () => {
    assert.match(OPERATORS_SQL, /SELECT dom\.id, dom\.ime\s+FROM dom/);
    assert.match(OPERATORS_SQL, /ISNULL\(dom\.\[out\], ''\) <> CHAR\(164\)/);
    assert.match(OPERATORS_SQL, /EXISTS \(SELECT 1 FROM guard WHERE guard\.idopr = dom\.id\)/);
    assert.match(WAREHOUSES_SQL, /skl\.sort <> 99/);
  });

  it("записва в една транзакция с активни тригери и после обновява txt", async () => {
    const { store, log, calls } = fakeStore();
    const created = await writeLk(store, parseLkCreate(body, null));
    assert.deepEqual(created, { ok: true, id: 901, nod: "41", razpadId: 501 });
    assert.deepEqual(log.slice(log.indexOf("begin")), [
      "begin",
      `tx:${LOCK_SQL}`,
      `tx:${LAST_ID_SQL}`,
      "tx:SET CONTEXT_INFO 0x0",
      `tx:${CREATE_SQL}`,
      `tx:${CHECK_CREATED_SQL}`,
      `tx:${TXT_SQL}`,
      "commit",
    ]);
    assert.deepEqual(calls.get(CREATE_SQL), { idusr: 7, idrazpad: 501, idgnm: 88, idskl_mat: 9, idskl_ceh: 20, kol: 12 });
    assert.equal(CREATE_SQL, "exec usp_elprom_LK_ZGP 'LK', @idusr, null, @idrazpad, @idgnm, @idskl_mat, @idskl_ceh, @kol, null");
    assert.match(TXT_SQL, /SET CONTEXT_INFO 0x234;[\s\S]*UPDATE opc[\s\S]*BEGIN CATCH\s+SET CONTEXT_INFO 0x0;\s+THROW;[\s\S]*SET CONTEXT_INFO 0x0;\s*$/);
  });

  it("отказва липсващ оператор и непознат склад преди запис", async () => {
    const missing = fakeStore(new Map([[OPERATOR_SQL, []]]));
    await assert.rejects(writeLk(missing.store, parseLkCreate(body, null)), /Операторът/);
    assert.ok(!missing.log.includes("begin"));
    const other = fakeStore();
    await assert.rejects(writeLk(other.store, parseLkCreate({ ...body, warehouseCehId: 77 }, null)), /Цех/);
    assert.ok(!other.log.includes("begin"));
  });

  it("връща транзакцията при грешка и не търси стара LK", async () => {
    for (const [statement, failure] of [
      [CREATE_SQL, new Error("приключен период")],
      [CREATE_SQL, []],
      [CREATE_SQL, [{ id: 800, nod: 30 }]],
      [TXT_SQL, new Error("txt")],
      [LOCK_SQL, [{ lockResult: -1 }]],
    ] as Array<[string, Row[] | Error]>) {
      const { store, log } = fakeStore(new Map([[statement, failure]]));
      await assert.rejects(writeLk(store, parseLkCreate(body, null)));
      assert.deepEqual(log.slice(-2), ["tx:SET CONTEXT_INFO 0x0", "rollback"]);
      assert.ok(!log.includes("commit"));
      assert.ok(!log.some((entry) => /order by id desc/i.test(entry)));
    }
  });

  it("не държи заключване върху редовете на opc", () => {
    assert.doesNotMatch(LAST_ID_SQL, /LOCK|WITH/i);
    assert.match(LOCK_SQL, /sp_getapplock/);
  });

  it("съобщава приключен период и нулира контекста след грешка 3609", async () => {
    for (const statement of [CREATE_SQL, TXT_SQL]) {
      const error = Object.assign(new Error("The transaction ended in the trigger."), {
        number: 3609,
        precedingErrors: [{ number: 50000, message: "Приключен период" }],
      });
      const { store, log } = fakeStore(new Map([[statement, error]]), true);
      await assert.rejects(writeLk(store, parseLkCreate(body, null)), (reason: Error & { status?: number }) => {
        assert.equal(reason.status, 409);
        assert.equal(reason.message, "Периодът е приключен. LK не е създадена. Приключен период");
        return true;
      });
      assert.deepEqual(log.slice(-2), ["rollback", "reset-after-abort"]);
      assert.ok(!log.includes("commit"));
    }
  });

  it("преизчислява +LK само за същия ред след успешна LK", async () => {
    const { store, log, calls } = fakeStore(new Map<string, Row[] | Error>([
      [ROW_RESURS_SQL, [{ id: 501, vid: "D", pril: 44, spril: 1, lk: 24 }]],
      [ROW_COMPONENTS_SQL, [{ id: 600, idgnm: 1, pril: 1, nal: 30 }]],
      [ROW_RESURS_UPDATE_SQL, []],
    ]));
    const created = await writeLkAndRecalc(store, parseLkCreate(body, null));
    assert.equal(created.resurs, 20);
    assert.deepEqual(calls.get(ROW_RESURS_SQL), { id: 501 });
    assert.deepEqual(calls.get(ROW_COMPONENTS_SQL), { id: 501 });
    assert.deepEqual(calls.get(ROW_RESURS_UPDATE_SQL), { id: 501, resurs: 20 });
    assert.deepEqual(log.slice(log.indexOf("commit")), [
      "commit",
      `read:${ROW_RESURS_SQL}`,
      `read:${ROW_COMPONENTS_SQL}`,
      "begin",
      `tx:${ROW_RESURS_UPDATE_SQL}`,
      "commit",
    ]);
    assert.match(ROW_RESURS_UPDATE_SQL, /SET CONTEXT_INFO 0x234;[\s\S]*WHERE id = @id;[\s\S]*SET CONTEXT_INFO 0x0;/);
  });

  it("пази създадената LK, ако преизчислението се провали", async () => {
    const { store, log } = fakeStore(new Map<string, Row[] | Error>([
      [ROW_RESURS_SQL, [{ id: 501, vid: "I", pril: 10, spril: 1, lk: 4 }]],
      [ROW_COMPONENTS_SQL, []],
      [ROW_RESURS_UPDATE_SQL, new Error("resurs write failed")],
    ]));
    const created = await writeLkAndRecalc(store, parseLkCreate(body, null));
    assert.equal(created.ok, true);
    assert.equal(created.resurs, null);
    assert.equal(created.resursError, "resurs write failed");
    assert.deepEqual(log.slice(-3), ["tx:SET CONTEXT_INFO 0x0", "rollback", "reset-after-abort"]);

    const failed = fakeStore(new Map([[CREATE_SQL, new Error("no")]]));
    await assert.rejects(writeLkAndRecalc(failed.store, parseLkCreate(body, null)));
    assert.ok(!failed.calls.has(ROW_RESURS_SQL));
  });

  it("спира двоен запис", async () => {
    const gate = new LkCreateGate();
    let writes = 0;
    let release: () => void = () => {};
    const write = async () => {
      writes += 1;
      await new Promise<void>((resolve) => (release = resolve));
      return { ok: true as const, id: 1, nod: "1", razpadId: 501 };
    };
    const input = parseLkCreate({ ...body, requestId: "request-1" }, null);
    const first = gate.run(input, write);
    const again = gate.run(input, write);
    await assert.rejects(gate.run(parseLkCreate(body, null), write), /вече се създава/);
    await assert.rejects(gate.run({ ...input, kol: 3 }, write), /други данни/);
    release();
    assert.deepEqual(await first, await again);
    assert.deepEqual(await gate.run(input, write), await first);
    assert.equal(writes, 1);
  });
});
