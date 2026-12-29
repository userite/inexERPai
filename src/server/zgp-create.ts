import {
  envOperatorId,
  finite,
  LkCreateError,
  type Operator,
  type Warehouse,
} from "../lk-create";
import { parseZgpCreate, PRODUCT_GP_WAREHOUSE_ID, zgpRemainder, zgpWarnings } from "../zgp-create";
import type { ZgpCreateInput, ZgpCreated, ZgpDefaults } from "../zgp-create";
import { orderLabel } from "../schedule";
import { sqlPassword } from "./db";
import { optionalEnv, publicError } from "./env";
import {
  closedPeriodError,
  oneWriter,
  OPERATOR_SQL,
  OPERATORS_SQL,
  recalcRowResurs,
  RESET_CONTEXT_SQL,
  sqlStore,
  WAREHOUSE_BY_ID_SQL,
  WAREHOUSES_SQL,
  type LkStore,
  type Row,
  type Session,
} from "./lk-create";

export const ZGP_ROW_SQL = `
  SELECT r.id, r.idgnm, RTRIM(r.vid) AS vid, RTRIM(r.nopc) AS nopc, p.nod, i.nop,
    ISNULL(lk.lk_kol, 0) AS lk, ISNULL(zgp.zgp_kol, 0) AS zgp
  FROM razpad r
  JOIN pro_izd i ON i.id = r.idizd AND i.status_k = 'start'
  JOIN pro_por p ON p.id = i.idpor
  JOIN lis sta ON sta.id = p.idstatus AND sta.vko = 'work_sta' AND sta.ime = 'start'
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
  WHERE r.id = @idrazpad AND r.f_bottom IS NULL
`;

/** Само избраният ред и преките му деца, не цялата база. */
export const MISSING_LK_SQL = `
  SELECT COUNT(*) AS missing
  FROM razpad r
  WHERE (r.id = @idrazpad OR r.idfat = @idrazpad)
    AND RTRIM(ISNULL(r.nopc, '')) IN ('1.2', '3')
    AND ISNULL((SELECT SUM(opc.dvikol) FROM opc WHERE opc.idrazpad = r.id AND opc.vid = '>'), 0) = 0
`;

/** Наличността на избрания ред и преките деца, както я чете desktop предупреждението. */
export const STOCK_SQL = `
  SELECT MIN(dbo.f_nal(r.idgnm)) AS nal
  FROM razpad r
  WHERE r.vid <> 'M' AND r.f_bottom IS NULL AND @idrazpad IN (r.id, r.idfat)
`;

export const ZGP_LOCK_SQL = `
  DECLARE @lock int;
  EXEC @lock = sp_getapplock
    @Resource = 'inexerpai_zgp_nod',
    @LockMode = 'Exclusive',
    @LockOwner = 'Transaction',
    @LockTimeout = 15000;
  SELECT @lock AS lockResult;
`;

export const LAST_ZGP_ID_SQL = `
  SELECT MAX(opc.id) AS lastId
  FROM opc
  WHERE opc.vid = 'g'
`;

export const CREATE_ZGP_SQL = `exec usp_elprom_LK_ZGP 'ZGP', @idusr, null, @idrazpad, @idgnm, @idskl_gp, @idskl_rsr, @kol, null`;

/** Клонът ZGP не връща ред, затова новият документ се чете по id, по-голямо от записаното преди извикването. */
export const FIND_CREATED_SQL = `
  SELECT TOP 1 opc.id, opc.nod
  FROM opc
  WHERE opc.vid = 'g' AND opc.idrazpad = @idrazpad AND opc.id > @lastId
  ORDER BY opc.id
`;

function text(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

function warehouse(row: Row): Warehouse {
  return { id: Number(row.id), kod: text(row.kod), ime: text(row.ime) };
}

async function loadRow(session: Session, razpadId: number): Promise<Row> {
  const result = await session.query(ZGP_ROW_SQL, { idrazpad: razpadId });
  const row = result.recordset[0];
  if (!row) throw new LkCreateError(`Няма стартиран ред razpad ${razpadId}.`, 404);
  return row;
}

async function warehouseList(session: Session): Promise<Warehouse[]> {
  return (await session.query(WAREHOUSES_SQL)).recordset.map(warehouse);
}

async function productWarehouse(session: Session, list: Warehouse[]): Promise<number | null> {
  if (list.some((item) => item.id === PRODUCT_GP_WAREHOUSE_ID)) return PRODUCT_GP_WAREHOUSE_ID;
  const row = (await session.query(WAREHOUSE_BY_ID_SQL, { idskl: PRODUCT_GP_WAREHOUSE_ID })).recordset[0];
  if (!row) return null;
  const item = warehouse(row);
  if (!item.ime) return null;
  list.push(item);
  return item.id;
}

export async function loadZgpDefaults(store: LkStore, razpadId: number, operatorDefault: number | null): Promise<ZgpDefaults> {
  const row = await loadRow(store.read, razpadId);
  const lk = finite(row.lk) ?? 0;
  const zgp = finite(row.zgp) ?? 0;
  const remainder = zgpRemainder(lk, zgp);
  const missing = finite((await store.read.query(MISSING_LK_SQL, { idrazpad: razpadId })).recordset[0]?.missing) ?? 0;
  const stock = finite((await store.read.query(STOCK_SQL, { idrazpad: razpadId })).recordset[0]?.nal);
  const vid = text(row.vid);
  const warehouses = await warehouseList(store.read);
  const warehouseGpId = vid === "I" ? await productWarehouse(store.read, warehouses) : null;
  const operators: Operator[] = (await store.read.query(OPERATORS_SQL)).recordset.map((item) => ({
    id: Number(item.id),
    ime: text(item.ime),
  }));
  return {
    razpadId,
    idgnm: finite(row.idgnm),
    vid,
    orderNo: orderLabel(row.nod, row.nop),
    lk,
    zgp,
    kol: remainder,
    maxKol: remainder,
    warnings: zgpWarnings({ vid, lk, stock, missingChildLk: missing > 0 }),
    warehouseGpId,
    warehouses,
    operatorId: operators.some((item) => item.id === operatorDefault) ? operatorDefault : null,
    operators,
  };
}

export async function writeZgp(store: LkStore, input: ZgpCreateInput): Promise<ZgpCreated> {
  const row = await loadRow(store.read, input.razpadId);
  const warehouses = await warehouseList(store.read);
  if (text(row.vid) === "I") await productWarehouse(store.read, warehouses);
  if (!warehouses.some((item) => item.id === input.warehouseGpId)) {
    throw new LkCreateError("Склад ГП не е в списъка на складовете.");
  }
  if (!warehouses.some((item) => item.id === input.warehouseRsrId)) {
    throw new LkCreateError("RSR цех не е в списъка на складовете.");
  }
  const operator = await store.read.query(OPERATOR_SQL, { idusr: input.operatorId });
  if (operator.recordset.length === 0) {
    throw new LkCreateError("Операторът не е активен dom запис с права в guard.");
  }

  const tx = await store.begin();
  let created: { id: number; nod: string };
  try {
    const lock = finite((await tx.query(ZGP_LOCK_SQL)).recordset[0]?.lockResult);
    if (lock == null || lock < 0) throw new LkCreateError("Друг ZGP се създава в момента. Опитайте отново.", 409);
    const lastId = finite((await tx.query(LAST_ZGP_ID_SQL)).recordset[0]?.lastId) ?? 0;

    await tx.batch(RESET_CONTEXT_SQL);
    await tx.query(CREATE_ZGP_SQL, {
      idusr: input.operatorId,
      idrazpad: input.razpadId,
      idgnm: finite(row.idgnm),
      idskl_gp: input.warehouseGpId,
      idskl_rsr: input.warehouseRsrId,
      kol: input.kol,
    });
    const found = (await tx.query(FIND_CREATED_SQL, { idrazpad: input.razpadId, lastId })).recordset[0];
    const id = finite(found?.id);
    const nod = found?.nod == null ? "" : String(found.nod).trim();
    if (id == null || id <= lastId || !nod) {
      throw new LkCreateError("usp_elprom_LK_ZGP не създаде нов ZGP за този ред.", 502);
    }
    created = { id, nod };
    await tx.commit();
  } catch (error) {
    const closed = closedPeriodError(error);
    const zgpClosed = closed ? new LkCreateError(closed.message.replace("LK не е създадена", "ZGP не е създаден"), closed.status) : null;
    let aborted = zgpClosed != null;
    if (!aborted) {
      try {
        await tx.batch(RESET_CONTEXT_SQL);
      } catch {
        aborted = true;
      }
    }
    try {
      await tx.rollback();
    } catch {
      aborted = true;
    }
    if (aborted) {
      try {
        await tx.resetAfterAbort();
      } catch {
        // Връзката е прекъсната и сесията вече не се ползва.
      }
    }
    throw zgpClosed ?? error;
  }
  return { ok: true, id: created.id, nod: created.nod, razpadId: input.razpadId };
}

/** ZGP вече е записан, затова грешка при преизчислението не отменя отговора. */
export async function writeZgpAndRecalc(store: LkStore, input: ZgpCreateInput): Promise<ZgpCreated> {
  const created = await writeZgp(store, input);
  try {
    return { ...created, resurs: await recalcRowResurs(store, input.razpadId) };
  } catch (error) {
    return { ...created, resurs: null, resursError: publicError(error, sqlPassword()) };
  }
}

export class ZgpCreateGate {
  private readonly running = new Set<number>();
  private readonly done = new Map<string, { key: string; result: Promise<ZgpCreated> }>();

  async run(input: ZgpCreateInput, write: (input: ZgpCreateInput) => Promise<ZgpCreated>): Promise<ZgpCreated> {
    const key = JSON.stringify([input.razpadId, input.kol, input.warehouseGpId, input.warehouseRsrId, input.operatorId]);
    if (input.requestId) {
      const previous = this.done.get(input.requestId);
      if (previous) {
        if (previous.key !== key) throw new LkCreateError("Този requestId вече е използван с други данни.", 409);
        return previous.result;
      }
    }
    if (this.running.has(input.razpadId)) {
      throw new LkCreateError("За този ред вече се създава ZGP.", 409);
    }
    this.running.add(input.razpadId);
    const result = write(input).finally(() => this.running.delete(input.razpadId));
    if (input.requestId) {
      const requestId = input.requestId;
      this.done.set(requestId, { key, result });
      result.catch(() => this.done.delete(requestId));
      if (this.done.size > 500) {
        const oldest = this.done.keys().next().value;
        if (oldest != null) this.done.delete(oldest);
      }
    }
    return result;
  }
}

const gate = new ZgpCreateGate();

function operatorDefault(): number | null {
  return envOperatorId(optionalEnv("INEX_LK_OPERATOR_ID"));
}

export async function zgpDefaults(razpadId: number): Promise<ZgpDefaults> {
  return loadZgpDefaults(await sqlStore(), razpadId, operatorDefault());
}

export async function createZgp(body: unknown, sessionOperator: number | null = null): Promise<ZgpCreated> {
  const input = sessionOperator == null
    ? parseZgpCreate(body, operatorDefault())
    : parseZgpCreate(body, null, sessionOperator);
  return gate.run(input, (next) => oneWriter(async () => writeZgpAndRecalc(await sqlStore(), next)));
}
