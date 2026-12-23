import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildWorkshop, earlierDate, formatDue, type RawLine } from "./schedule";

function line(patch: Partial<RawLine> & Pick<RawLine, "izdId" | "vid">): RawLine {
  return {
    razpadId: patch.razpadId ?? patch.izdId,
    idgnm: patch.idgnm ?? null,
    izdId: patch.izdId,
    vid: patch.vid,
    nod: patch.nod ?? "6031",
    nop: patch.nop ?? 1,
    pril: patch.pril ?? 10,
    spril: patch.spril ?? 1,
    client: patch.client ?? "Клиент",
    ime: patch.ime ?? "Изделие",
    ozn: patch.ozn ?? null,
    productIme: patch.productIme ?? "Двигател",
    productOzn: patch.productOzn ?? null,
    grp: patch.grp ?? null,
    dat2: patch.dat2 ?? "2026-03-01",
    lk: patch.lk ?? null,
    resurs: patch.resurs ?? null,
    zgp: patch.zgp ?? null,
    nal: patch.nal ?? null,
  };
}

describe("buildWorkshop", () => {
  it("поставя изделията по pro_por.dat2, а при равен срок по име", () => {
    const view = buildWorkshop([
      line({ izdId: 1, vid: "I", ime: "Бета", dat2: "2026-04-01" }),
      line({ izdId: 2, vid: "I", ime: "Алфа", dat2: "2026-02-01" }),
      line({ izdId: 3, vid: "I", ime: "Алфа две", ozn: "Б", dat2: "2026-02-01" }),
    ]);

    assert.deepEqual(view.products.map((row) => [row.name, row.due]), [
      ["Алфа", "2026-02-01"],
      ["Алфа две Б", "2026-02-01"],
      ["Бета", "2026-04-01"],
    ]);
    assert.equal(view.products[0].plan, "10");
    assert.equal(view.products[0].orderNo, "6031.1");
    assert.equal(view.products[0].lk, "");
    assert.equal(view.products[0].zgp, "");
  });

  it("събира пуснатите лимитни карти по реда и по сгънатия детайл", () => {
    const view = buildWorkshop([
      line({ izdId: 1, vid: "I", lk: 4, zgp: 3 }),
      line({ izdId: 2, vid: "D", idgnm: 10, ime: "Ротор", grp: "РОТОР", lk: 10, zgp: 2, nal: 8 }),
      line({ izdId: 3, vid: "D", idgnm: 10, ime: "Ротор", grp: "РОТОР", lk: 15, zgp: 7, nal: 8 }),
      line({ izdId: 4, vid: "D", idgnm: 11, ime: "Вал", grp: "РОТОР", lk: null, zgp: null, nal: 0 }),
    ]);

    assert.equal(view.products[0].lk, "4");

    const shown = buildWorkshop([
      line({ izdId: 1, vid: "I", lk: 35, resurs: 6 }),
      line({ izdId: 2, vid: "D", idgnm: 10, ime: "Ротор", grp: "РОТОР", lk: 10, resurs: 2 }),
      line({ izdId: 3, vid: "D", idgnm: 10, ime: "Ротор", grp: "РОТОР", lk: 25, resurs: 4 }),
    ]);
    assert.equal(shown.products[0].lk, "35 + 6");
    assert.equal(shown.groups[0].rows[0].lk, "35 + 6");
    assert.equal(view.products[0].zgp, "3");
    assert.deepEqual(
      view.groups[0].rows.map((row) => [row.name, row.lk, row.zgp, row.nal]),
      [
        ["Вал", "", "", "0"],
        ["Ротор", "25", "9", "8"],
      ],
    );
  });

  it("групира детайлите по име на група, празната е последна, а вътре реди по срок", () => {
    const view = buildWorkshop([
      line({ izdId: 1, vid: "D", idgnm: 10, ime: "Ротор", ozn: "Б", grp: "РОТОР", dat2: "2026-04-01" }),
      line({ izdId: 2, vid: "D", idgnm: 10, ime: "Ротор", ozn: "Б", grp: "РОТОР", dat2: "2026-01-15" }),
      line({ izdId: 3, vid: "D", idgnm: 11, ime: "Ротор", ozn: "А", grp: "РОТОР", dat2: "2026-02-01" }),
      line({ izdId: 4, vid: "D", idgnm: 12, ime: "Статор", grp: "СТАТОР", dat2: "2026-01-01" }),
      line({ izdId: 5, vid: "O", idgnm: 13, ime: "Вал", grp: null, dat2: "2026-06-01" }),
      line({ izdId: 6, vid: "I", idgnm: 99, ime: "Двигател" }),
    ]);

    assert.equal(view.products.length, 1);
    assert.deepEqual(view.groups.map((group) => group.name), ["РОТОР", "СТАТОР", ""]);
    assert.deepEqual(view.groups[0].rows.map((row) => [row.name, row.due]), [
      ["Ротор Б", "2026-01-15"],
      ["Ротор А", "2026-02-01"],
    ]);
    assert.equal(view.groups[2].rows[0].name, "Вал");
  });

  it("под събрания детайл пази отделните поръчки с клиент, изделие и план", () => {
    const view = buildWorkshop([
      line({
        razpadId: 21,
        izdId: 2,
        vid: "D",
        idgnm: 10,
        ime: "Ротор",
        grp: "РОТОР",
        nod: "100",
        nop: 2,
        client: "Алфа",
        productIme: "Двигател",
        productOzn: "A",
        pril: 4,
        spril: 2,
        dat2: "2026-04-01",
        lk: 3,
        resurs: 1,
        zgp: 1,
        nal: 8,
      }),
      line({
        razpadId: 22,
        izdId: 3,
        vid: "D",
        idgnm: 10,
        ime: "Ротор",
        grp: "РОТОР",
        nod: "100",
        nop: 1,
        client: "Бета",
        productIme: "Двигател",
        pril: 5,
        spril: 2,
        dat2: "2026-03-01",
        lk: 6,
        resurs: 2,
        zgp: 0,
        nal: 8,
      }),
    ]);

    const row = view.groups[0].rows[0];
    assert.equal(row.lk, "9 + 3");
    assert.equal(row.zgp, "1");
    assert.equal(row.plan, "18");
    assert.equal(row.due, "2026-03-01");
    assert.equal(row.nal, "8");
    assert.deepEqual(
      row.sources.map((source) => [source.orderNo, source.client, source.product, source.due, source.plan, source.lk, source.zgp, source.nal]),
      [
        ["100.1", "Бета", "Двигател", "2026-03-01", "10", "6 + 2", "0", "8"],
        ["100.2", "Алфа", "Двигател A", "2026-04-01", "8", "3 + 1", "1", "8"],
      ],
    );
  });
});

describe("dates", () => {
  it("взема pro_por.dat2 и я показва без отместване", () => {
    const view = buildWorkshop([
      line({ izdId: 1, vid: "I", dat2: "2025-11-08" }),
      line({ izdId: 2, vid: "D", idgnm: 10, ime: "Ротор", dat2: "2025-11-05" }),
    ]);
    assert.equal(view.products[0].due, "2025-11-08");
    assert.equal(view.groups[0].rows[0].due, "2025-11-05");
    assert.equal(earlierDate("2025-11-08", "2025-11-05"), "2025-11-05");
    assert.equal(formatDue("2025-11-05"), "05.11.2025");
  });
});
