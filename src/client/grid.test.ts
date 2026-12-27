import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyMark, cellKey, detailRows, filterWorkshop, lkTargetId, productRows, restoredMarks, summedRazpadId } from "./grid";
import type { WorkshopView } from "../schedule";

const view: WorkshopView = {
  products: [
    {
      izdId: 1,
      razpadId: 5,
      orderNo: "90.1",
      client: "Гама",
      name: "Помпа",
      plan: "4",
      due: "2026-05-01",
      lk: "1 + 0",
      zgp: "0",
      nal: "2",
    },
  ],
  groups: [
    {
      name: "РОТОР",
      rows: [
        {
          idgnm: 10,
          name: "Ротор",
          due: "2026-03-01",
          plan: "18",
          lk: "9 + 3",
          zgp: "1",
          nal: "8",
          sources: [
            {
              razpadId: 22,
              orderNo: "100.1",
              client: "Бета",
              product: "Двигател",
              plan: "10",
              due: "2026-03-01",
              lk: "6 + 2",
              zgp: "0",
              nal: "8",
            },
            {
              razpadId: 21,
              orderNo: "100.2",
              client: "Алфа",
              product: "Двигател A",
              plan: "8",
              due: "2026-04-01",
              lk: "3 + 1",
              zgp: "1",
              nal: "8",
            },
          ],
        },
        {
          idgnm: 11,
          name: "Вал",
          due: "2026-06-01",
          plan: "2",
          lk: "0 + 0",
          zgp: "0",
          nal: "1",
          sources: [
            {
              razpadId: 30,
              orderNo: "200.1",
              client: "Гама",
              product: "Редуктор",
              plan: "2",
              due: "2026-06-01",
              lk: "0 + 0",
              zgp: "0",
              nal: "1",
            },
          ],
        },
      ],
    },
  ],
};

describe("filterWorkshop", () => {
  it("при съвпадение на поръчка пази събрания детайл и маха другите поръчки", () => {
    const next = filterWorkshop(view, "Бета");
    assert.equal(next.products.length, 0);
    assert.equal(next.groups[0]?.rows.length, 1);
    assert.equal(next.groups[0]?.rows[0]?.name, "Ротор");
    assert.deepEqual(next.groups[0]?.rows[0]?.sources.map((source) => source.orderNo), ["100.1"]);
  });

  it("при съвпадение на събрания детайл пази редовете на поръчките", () => {
    const next = filterWorkshop(view, "Ротор");
    assert.deepEqual(next.groups[0]?.rows[0]?.sources.map((source) => source.orderNo), ["100.1", "100.2"]);
    assert.equal(next.groups[0]?.rows.some((row) => row.name === "Вал"), false);
  });

  it("намира ред по razpad.id", () => {
    const order = filterWorkshop(view, "22");
    assert.deepEqual(order.groups[0]?.rows[0]?.sources.map((source) => source.razpadId), [22]);
    const product = filterWorkshop({ ...view, products: [{ ...view.products[0]!, razpadId: 777 }] }, "777");
    assert.deepEqual(product.products.map((row) => row.razpadId), [777]);
  });
});

describe("summedRazpadId", () => {
  it("показва razpad.id на събрания ред само при една поръчка", () => {
    const [several, single] = view.groups[0]!.rows;
    assert.equal(summedRazpadId(several!), "");
    assert.equal(summedRazpadId(single!), "30");
  });
});

describe("applyMark", () => {
  const rows = [...productRows(view.products), ...detailRows(view.groups[0]!, 0)];

  it("маркира една клетка, после с Ctrl добавя втора", () => {
    const first = applyMark({ kind: "cell", keys: [], anchor: null }, rows, { kind: "cell", key: cellKey("s-22", "lk") }, { ctrl: false, shift: false });
    const second = applyMark(first, rows, { kind: "cell", key: cellKey("s-21", "lk") }, { ctrl: true, shift: false });
    assert.deepEqual(second.keys, [cellKey("s-22", "lk"), cellKey("s-21", "lk")]);
  });

  it("с Shift маркира редовете между два реда", () => {
    const first = applyMark({ kind: "row", keys: [], anchor: null }, rows, { kind: "row", key: "s-22" }, { ctrl: false, shift: false });
    const second = applyMark(first, rows, { kind: "row", key: "s-21" }, { ctrl: false, shift: true });
    assert.deepEqual(second.keys, ["s-22", "s-21"]);
  });
});

describe("lkTargetId", () => {
  it("връща един razpad.id и отказва събран ред с няколко поръчки", () => {
    assert.equal(lkTargetId(view, "p-1"), 5);
    assert.equal(lkTargetId(view, "s-22"), 22);
    assert.equal(lkTargetId(view, "d-10"), null);
    assert.equal(lkTargetId(view, "d-11"), 30);
  });
});

describe("restoredMarks", () => {
  it("връща маркировката само за видими редове", () => {
    const rows = productRows(view.products);
    const key = cellKey("p-1", "lk");
    const marks = { kind: "cell" as const, keys: [key], anchor: key };
    assert.deepEqual(restoredMarks(marks, rows), marks);
    assert.deepEqual(restoredMarks(marks, []), { kind: "cell", keys: [], anchor: null });
    const row = { kind: "row" as const, keys: ["p-1"], anchor: "p-1" };
    assert.deepEqual(restoredMarks(row, rows), row);
  });
});
