import sql from "mssql";
import { lkBreakdown, type ComponentStock, type LkBreakdown } from "../lk-resurs";
import { connection } from "./db";

const started = `
  JOIN pro_izd i ON i.id = r.idizd AND i.status_k = 'start'
  JOIN pro_por p ON p.id = i.idpor
  JOIN lis sta ON sta.id = p.idstatus AND sta.vko = 'work_sta' AND sta.ime = 'start'
`;

type ScheduleRow = {
  id: number;
  vid: string | null;
  pril: unknown;
  spril: unknown;
  lk: unknown;
};

export type WorkshopBreakdown = {
  rows: Record<string, LkBreakdown>;
};

/** Чете плана, генерираното LK и компонентите. Не пише razpad.resurs. */
export async function loadBreakdown(workshopId: number): Promise<WorkshopBreakdown> {
  const pool = await connection();
  const rows = await pool.request().input("id", sql.Int, workshopId).query(`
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
    WHERE r.f_bottom IS NULL AND r.idzve = @id
  `);

  const components = await pool.request().input("id", sql.Int, workshopId).query(`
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
      WHERE r.f_bottom IS NULL AND r.idzve = @id
    )
  `);

  const byParent = new Map<number, ComponentStock[]>();
  for (const row of components.recordset as Array<ComponentStock & { idfat: number }>) {
    const list = byParent.get(row.idfat) ?? [];
    list.push(row);
    byParent.set(row.idfat, list);
  }

  const result: Record<string, LkBreakdown> = {};
  for (const row of rows.recordset as ScheduleRow[]) {
    result[String(row.id)] = lkBreakdown(planOrNull(row), row.lk, byParent.get(row.id) ?? []);
  }
  return { rows: result };
}

function planOrNull(row: ScheduleRow): number | null {
  const plan = asFinite(row.pril);
  if (plan == null) return null;
  if (row.vid?.trim() === "I") return plan;
  const cumulative = asFinite(row.spril);
  if (cumulative == null) return null;
  return plan * cumulative;
}

function asFinite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}
