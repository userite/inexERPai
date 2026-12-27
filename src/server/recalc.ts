import sql from "mssql";
import { extraWholeUnits, LkResursError, planQuantity, type ComponentStock } from "../lk-resurs";
import { connection } from "./db";

const started = `
  JOIN pro_izd i ON i.id = r.idizd AND i.status_k = 'start'
  JOIN pro_por p ON p.id = i.idpor
  JOIN lis sta ON sta.id = p.idstatus AND sta.vko = 'work_sta' AND sta.ime = 'start'
  JOIN lis zve ON zve.id = r.idzve AND zve.vko = 'work_zveno'
`;

export type ScheduleRow = {
  id: number;
  vid: string | null;
  pril: unknown;
  spril: unknown;
  lk: unknown;
};

export type RecalcSummary = {
  ok: true;
  updated: number;
};

export function rowResurs(row: ScheduleRow, components: ComponentStock[]): number {
  return extraWholeUnits(planQuantity(row.vid, row.pril, row.spril), row.lk, components);
}

export const ROW_RESURS_SQL = `
  SELECT
    r.id,
    RTRIM(r.vid) AS vid,
    i.pril,
    r.spril,
    (SELECT SUM(opc.dvikol) FROM opc WHERE opc.idrazpad = r.id AND opc.vid = '>') AS lk
  FROM razpad r
  ${started}
  WHERE r.f_bottom IS NULL AND r.id = @id
`;

export const ROW_COMPONENTS_SQL = `
  SELECT
    c.id,
    c.idgnm,
    c.pril,
    dbo.f_nal(c.idgnm) AS nal
  FROM razpad c
  WHERE c.idfat = @id
`;

export const ROW_RESURS_UPDATE_SQL = `
  SET CONTEXT_INFO 0x234;
  BEGIN TRY
    UPDATE razpad
    SET resurs = @resurs
    WHERE id = @id;
  END TRY
  BEGIN CATCH
    SET CONTEXT_INFO 0x0;
    THROW;
  END CATCH
  SET CONTEXT_INFO 0x0;
`;

export async function recalculateResurs(): Promise<RecalcSummary> {
  const pool = await connection();
  await assertReadable(pool);

  const rows = await pool.request().query(`
    SELECT
      r.id,
      RTRIM(r.vid) AS vid,
      i.pril,
      r.spril,
      lk.lk_kol AS lk
    FROM razpad r
    ${started}
    LEFT JOIN (
      SELECT opc.idrazpad, SUM(opc.dvikol) AS lk_kol
      FROM opc
      WHERE opc.idrazpad IS NOT NULL AND opc.vid = '>'
      GROUP BY opc.idrazpad
    ) lk ON ISNULL(lk.idrazpad, 0) = r.id
    WHERE r.f_bottom IS NULL
  `);

  const components = await pool.request().query(`
    SELECT
      c.idfat,
      c.id,
      c.idgnm,
      c.pril,
      dbo.f_nal(c.idgnm) AS nal
    FROM razpad c
    WHERE c.idfat IN (
      SELECT r.id
      FROM razpad r
      ${started}
      WHERE r.f_bottom IS NULL
    )
  `);

  const byParent = new Map<number, ComponentStock[]>();
  for (const row of components.recordset as Array<ComponentStock & { idfat: number }>) {
    const list = byParent.get(row.idfat) ?? [];
    list.push(row);
    byParent.set(row.idfat, list);
  }

  const updates: Array<{ id: number; resurs: number }> = [];
  for (const row of rows.recordset as ScheduleRow[]) {
    try {
      updates.push({ id: row.id, resurs: rowResurs(row, byParent.get(row.id) ?? []) });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new LkResursError(`Ред razpad ${row.id}: ${detail}`);
    }
  }

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).batch("SET CONTEXT_INFO 0x234");
    for (const item of updates) {
      await new sql.Request(tx)
        .input("id", sql.Int, item.id)
        .input("resurs", sql.Int, item.resurs)
        .query(`
          UPDATE razpad
          SET resurs = @resurs
          WHERE id = @id
        `);
    }
    await new sql.Request(tx).batch("SET CONTEXT_INFO 0x0");
    await tx.commit();
  } catch (error) {
    try {
      await new sql.Request(tx).batch("SET CONTEXT_INFO 0x0");
    } catch {
      // Връщаме контекста, дори ако самият запис вече е спрял.
    }
    await tx.rollback();
    throw error;
  }

  return { ok: true, updated: updates.length };
}

async function assertReadable(pool: sql.ConnectionPool): Promise<void> {
  try {
    await pool.request().query(`
      SELECT TOP 0 r.resurs, r.pril, r.spril, r.idfat, r.idgnm, r.vid, i.pril
      FROM razpad r
      JOIN pro_izd i ON i.id = r.idizd
    `);
    await pool.request().query(`SELECT dbo.f_nal(CAST(0 AS int)) AS nal`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new LkResursError(
      `Преизчислението спря: не може да се прочете razpad.resurs, razpad.pril, razpad.spril, razpad.idfat, pro_izd.pril или dbo.f_nal. ${detail}`,
    );
  }
}
