import sql from "mssql";
import { buildWorkshop, type RawLine, type WorkshopView } from "../schedule";
import { connection } from "./db";

const started = `
  JOIN pro_izd i ON i.id = r.idizd AND i.status_k = 'start'
  JOIN pro_por p ON p.id = i.idpor
  JOIN lis sta ON sta.id = p.idstatus AND sta.vko = 'work_sta' AND sta.ime = 'start'
`;

export type Workshop = { id: number; name: string };

export async function listWorkshops(): Promise<Workshop[]> {
  const pool = await connection();
  const result = await pool.request().query(`
    SELECT zve.id, zve.ime AS name
    FROM razpad r
    ${started}
    JOIN lis zve ON zve.id = r.idzve AND zve.vko = 'work_zveno'
    WHERE r.f_bottom IS NULL
    GROUP BY zve.id, zve.ime
    ORDER BY zve.ime, zve.id
  `);
  return result.recordset.map((row: { id: number; name: string }) => ({
    id: row.id,
    name: row.name?.trim() ?? "",
  }));
}

export async function loadWorkshop(id: number): Promise<WorkshopView | null> {
  const pool = await connection();
  const known = await pool.request().input("id", sql.Int, id).query(`
    SELECT TOP 1 zve.ime
    FROM lis zve
    WHERE zve.id = @id AND zve.vko = 'work_zveno'
  `);
  if (known.recordset.length === 0) return null;

  const result = await pool.request().input("id", sql.Int, id).query(`
    SELECT
      r.id AS razpadId,
      r.idgnm,
      i.id AS izdId,
      RTRIM(r.vid) AS vid,
      p.nod,
      i.nop,
      i.pril,
      r.spril,
      k.ime AS client,
      CASE WHEN RTRIM(r.vid) = 'I' THEN pg.ime ELSE g.ime END AS ime,
      CASE WHEN RTRIM(r.vid) = 'I' THEN pg.ozn ELSE g.ozn END AS ozn,
      pg.ime AS productIme,
      pg.ozn AS productOzn,
      grp.ime AS grp,
      p.dat1,
      i.datp,
      lk.lk_kol AS lk,
      r.resurs,
      zgp.zgp_kol AS zgp,
      nal.nal_moi AS nal
    FROM razpad r
    ${started}
    LEFT JOIN kli k ON k.id = p.idkli
    LEFT JOIN gnm g ON g.id = r.idgnm
    LEFT JOIN gnm pg ON pg.id = i.idizd
    LEFT JOIN (
      SELECT opc.idrazpad, SUM(opc.dvikol) AS lk_kol
      FROM opc
      WHERE opc.idrazpad IS NOT NULL AND opc.vid = '>'
      GROUP BY opc.idrazpad
    ) lk ON ISNULL(lk.idrazpad, 0) = r.id
    LEFT JOIN (
      SELECT ppp.idrazpad, SUM(ppp.kol) AS zgp_kol
      FROM ppp
      INNER JOIN opp ON opp.id = ppp.idopp
      INNER JOIN opc ON opc.id = opp.idopc
      WHERE ppp.idrazpad IS NOT NULL AND opc.vid = 'g' AND opp.vid = '+'
      GROUP BY ppp.idrazpad
    ) zgp ON ISNULL(zgp.idrazpad, 0) = r.id
    LEFT JOIN (
      SELECT
        mes.idgnm,
        ROW_NUMBER() OVER (PARTITION BY mes.idgnm ORDER BY mes.dat DESC) AS nopo,
        CONVERT(numeric(12, 4), ISNULL(SUM(ISNULL(mes.kol, 0)), 0)) AS nal_moi
      FROM mes
      LEFT JOIN skl ON skl.id = mes.idskl
      WHERE ISNULL(skl.sklmoi, '') <> ''
      GROUP BY mes.idgnm, mes.dat
    ) nal ON nal.idgnm = r.idgnm AND nal.nopo = 1
    OUTER APPLY (
      SELECT TOP 1 t.ime
      FROM tbl_cross t
      WHERE t.id1 = r.idgnm AND t.vko = 'g'
      ORDER BY t.id
    ) grp
    WHERE r.f_bottom IS NULL AND r.idzve = @id
  `);

  return buildWorkshop(result.recordset as RawLine[]);
}
