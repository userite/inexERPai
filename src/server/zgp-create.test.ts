import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseZgpCreate, PRODUCT_GP_WAREHOUSE_ID, zgpRemainder, zgpWarnings } from "../zgp-create";
import {
  CREATE_ZGP_SQL,
  FIND_CREATED_SQL,
  LAST_ZGP_ID_SQL,
  loadZgpDefaults,
  MISSING_LK_SQL,
  STOCK_SQL,
  writeZgp,
  ZGP_LOCK_SQL,
  ZGP_ROW_SQL,
} from "./zgp-create";
import { OPERATOR_SQL, OPERATORS_SQL, WAREHOUSE_BY_ID_SQL, WAREHOUSES_SQL, type LkStore, type Row, type Session } from "./lk-create";

const body = { razpadId: 501, kol: 4, warehouseGpId: 9, warehouseRsrId: 20, operatorId: 7, confirm: true };

function fakeStore(overrides: Map<string, Row[] | Error> = new Map()) {
  const log: string[] = [];
  const calls = new Map<string, Record<string, number | null>>();
  const data = new Map<string, Row[] | Error>([
    [ZGP_ROW_SQL, [{ id: 501, idgnm: 88, vid: "D", nopc: "1", nod: "1200", nop: 1, lk: 10, zgp: 6 }]],
    [MISSING_LK_SQL, [{ missing: 0 }]],
    [STOCK_SQL, [{ nal: 3 }]],
    [WAREHOUSES_SQL, [{ id: 9, kod: "09", ime: "Материали" }, { id: 20, kod: "20", ime: "Цех" }, { id: PRODUCT_GP_WAREHOUSE_ID, kod: "GP", ime: "СКЛАД ГП-ПЛОВДИВ" }]],
    [WAREHOUSE_BY_ID_SQL, [{ id: PRODUCT_GP_WAREHOUSE_ID, kod: "GP", ime: "СКЛАД ГП-ПЛОВДИВ" }]],
    [OPERATORS_SQL, [{ id: 7, ime: "Оператор", par: "secret" }]],
    [OPERATOR_SQL, [{ id: 7 }]],
    [ZGP_LOCK_SQL, [{ lockResult: 0 }]],
    [LAST_ZGP_ID_SQL, [{ lastId: 900 }]],
    [CREATE_ZGP_SQL, []],
    [FIND_CREATED_SQL, [{ id: 901, nod: 12 }]],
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
        rollback: async () => void log.push("rollback"),
        resetAfterAbort: async () => void log.push("reset-after-abort"),
      };
    },
  };
  return { store, log, calls };
}

describe("ZGP input", () => {
  it("смята остатъка и предупрежденията", () => {
    assert.equal(zgpRemainder(10, 6), 4);
    assert.equal(zgpRemainder(2, 6), 0);
    assert.equal(zgpRemainder(null, null), 0);
    assert.deepEqual(zgpWarnings({ vid: "D", lk: 0, stock: -2, missingChildLk: true }), [
      "Липсва ЛК! Стартирай ЛК и след това ZGP!",
      "Липсва ЛК за 1.2 или 3 !",
      "Липсва наличност - -2",
    ]);
    assert.equal(zgpWarnings({ vid: "I", lk: 1, stock: 0, missingChildLk: true })[0], "Отчет на Двигател - Липсва ОТЧЕТ на 1.2 или 3 !");
    assert.deepEqual(parseZgpCreate(body, null), { razpadId: 501, kol: 4, warehouseGpId: 9, warehouseRsrId: 20, operatorId: 7, requestId: null });
    assert.equal(parseZgpCreate({ ...body, operatorId: 99 }, null, 7).operatorId, 7);
    assert.throws(() => parseZgpCreate({ ...body, confirm: false }, null), /confirm: true/);
    assert.throws(() => parseZgpCreate({ ...body, kol: 0 }, null), /Количество/);
    assert.throws(() => parseZgpCreate({ ...body, warehouseRsrId: "" }, null), /RSR цех/);
  });

  it("чете показаното LK и ZGP и оставя RSR цех празен", async () => {
    const defaults = await loadZgpDefaults(fakeStore().store, 501, 7);
    assert.equal(defaults.kol, 4);
    assert.equal(defaults.maxKol, 4);
    assert.equal(defaults.warehouseGpId, null);
    assert.equal(defaults.operatorId, 7);
    assert.deepEqual(defaults.warnings, []);
    assert.match(ZGP_ROW_SQL, /opc\.vid = '>'/);
    assert.match(ZGP_ROW_SQL, /opc\.vid = 'g' AND opp\.vid = '\+'/);
    assert.doesNotMatch(ZGP_ROW_SQL, /plan_grafik|godni/);
  });

  it("за изделие предлага склада ГП и предупреждава без да спира", async () => {
    const product = fakeStore(new Map<string, Row[] | Error>([
      [ZGP_ROW_SQL, [{ id: 501, idgnm: 88, vid: "I", nopc: "", nod: "1200", nop: 1, lk: 0, zgp: 0 }]],
      [MISSING_LK_SQL, [{ missing: 1 }]],
      [STOCK_SQL, [{ nal: 0 }]],
    ]));
    const defaults = await loadZgpDefaults(product.store, 501, null);
    assert.equal(defaults.warehouseGpId, PRODUCT_GP_WAREHOUSE_ID);
    assert.equal(defaults.kol, 0);
    assert.equal(defaults.maxKol, 0);
    assert.equal(defaults.warnings.length, 3);
    assert.match(MISSING_LK_SQL, /r\.id = @idrazpad OR r\.idfat = @idrazpad/);
    assert.doesNotMatch(MISSING_LK_SQL, /FROM razpad\s+WHERE RTRIM/);
  });

  it("записва ZGP в една транзакция и не обновява plan_grafik", async () => {
    const { store, log, calls } = fakeStore();
    const created = await writeZgp(store, parseZgpCreate(body, null));
    assert.deepEqual(created, { ok: true, id: 901, nod: "12", razpadId: 501 });
    assert.deepEqual(log.slice(log.indexOf("begin")), [
      "begin",
      `tx:${ZGP_LOCK_SQL}`,
      `tx:${LAST_ZGP_ID_SQL}`,
      "tx:SET CONTEXT_INFO 0x0",
      `tx:${CREATE_ZGP_SQL}`,
      `tx:${FIND_CREATED_SQL}`,
      "commit",
    ]);
    assert.deepEqual(calls.get(CREATE_ZGP_SQL), { idusr: 7, idrazpad: 501, idgnm: 88, idskl_gp: 9, idskl_rsr: 20, kol: 4 });
    assert.deepEqual(calls.get(FIND_CREATED_SQL), { idrazpad: 501, lastId: 900 });
    assert.equal(CREATE_ZGP_SQL, "exec usp_elprom_LK_ZGP 'ZGP', @idusr, null, @idrazpad, @idgnm, @idskl_gp, @idskl_rsr, @kol, null");
    assert.ok(!log.some((entry) => /plan_grafik|godni/i.test(entry)));
  });

  it("не приема стар ZGP и връща транзакцията", async () => {
    for (const [statement, failure] of [
      [CREATE_ZGP_SQL, new Error("приключен период")],
      [FIND_CREATED_SQL, []],
      [FIND_CREATED_SQL, [{ id: 800, nod: 3 }]],
      [ZGP_LOCK_SQL, [{ lockResult: -1 }]],
    ] as Array<[string, Row[] | Error]>) {
      const { store, log } = fakeStore(new Map([[statement, failure]]));
      await assert.rejects(writeZgp(store, parseZgpCreate(body, null)));
      assert.deepEqual(log.slice(-2), ["tx:SET CONTEXT_INFO 0x0", "rollback"]);
      assert.ok(!log.includes("commit"));
    }
  });

  it("отказва липсващ оператор и RSR цех извън списъка", async () => {
    const missing = fakeStore(new Map([[OPERATOR_SQL, []]]));
    await assert.rejects(writeZgp(missing.store, parseZgpCreate(body, null)), /Операторът/);
    assert.ok(!missing.log.includes("begin"));
    const other = fakeStore();
    await assert.rejects(writeZgp(other.store, parseZgpCreate({ ...body, warehouseRsrId: 77 }, null)), /RSR цех/);
    assert.ok(!other.log.includes("begin"));
  });
});
