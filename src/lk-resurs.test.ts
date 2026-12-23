import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extraWholeUnits, formatLkCell, lkBreakdown, LkResursError, planQuantity } from "./lk-resurs";

describe("planQuantity", () => {
  it("за изделие взема pro_izd.pril, за детайл умножава по razpad.spril", () => {
    assert.equal(planQuantity("I", 40, 9), 40);
    assert.equal(planQuantity("D", 10, 2.5), 25);
  });

  it("спира, ако планът на детайла не може да се сметне", () => {
    assert.throws(() => planQuantity("D", 10, null), LkResursError);
  });
});

describe("extraWholeUnits", () => {
  it("вади вече пуснатото LK и ограничава остатъка с целите бройки от компонентите", () => {
    const extra = extraWholeUnits(41, 35, [
      { id: 1, idgnm: 10, pril: 1, nal: 8 },
      { id: 2, idgnm: 11, pril: 2, nal: 12 },
    ]);
    assert.equal(extra, 6);
    assert.equal(formatLkCell("35", String(extra)), "35 + 6");
  });

  it("не пуска повече от остатъка до плана и реже дробната наличност надолу", () => {
    assert.equal(
      extraWholeUnits(41, 35, [{ id: 1, idgnm: 10, pril: 1, nal: 20.9 }]),
      6,
    );
    assert.equal(
      extraWholeUnits(10, 0, [{ id: 1, idgnm: 10, pril: 2, nal: 5.9 }]),
      2,
    );
  });

  it("при отрицателна наличност не записва отрицателни бройки", () => {
    assert.equal(extraWholeUnits(10, 1, [{ id: 1, idgnm: 10, pril: 1, nal: -3 }]), 0);
  });

  it("без компоненти оставя само целия остатък до плана", () => {
    assert.equal(extraWholeUnits(10, 4, []), 6);
  });

  it("пропуска компонент без положително razpad.pril и не спира сметката", () => {
    const extra = extraWholeUnits(20, 4, [
      { id: 50388445, idgnm: 10, pril: 0, nal: 1 },
      { id: 2, idgnm: 11, pril: null, nal: null },
      { id: 3, idgnm: 12, pril: -2, nal: 3 },
      { id: 4, idgnm: 13, pril: 2, nal: 18 },
    ]);
    assert.equal(extra, 9);
  });

  it("ако всички компоненти са без положително pril, остава целият остатък до плана", () => {
    assert.equal(
      extraWholeUnits(10, 4, [{ id: 50388445, idgnm: null, pril: 0, nal: null }]),
      6,
    );
  });

  it("разбивката показва план, генерирано LK, остатък и цели бройки на компонента", () => {
    const shown = lkBreakdown(41, 35, [
      { id: 1, idgnm: 10, pril: 1, nal: 8 },
      { id: 2, idgnm: 11, pril: 2, nal: 12 },
      { id: 3, idgnm: 12, pril: 0, nal: 4 },
    ]);
    assert.equal(shown.plan, 41);
    assert.equal(shown.generated, 35);
    assert.equal(shown.remainder, 6);
    assert.deepEqual(
      shown.components.map((component) => [component.idgnm, component.pril, component.nal, component.units, component.skipped]),
      [
        [10, 1, 8, 8, false],
        [11, 2, 12, 6, false],
        [12, 0, 4, null, true],
      ],
    );
  });

  it("спира, ако наличността на компонент не е прочетена", () => {
    assert.throws(
      () => extraWholeUnits(10, 0, [{ id: 7, idgnm: 10, pril: 1, nal: null }]),
      LkResursError,
    );
  });
});
