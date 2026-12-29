import sql from "mssql";
import {
  createdFromRecordsets,
  defaultKol,
  envOperatorId,
  finite,
  LkCreateError,
  parseLkCreate,
  stockWarning,
  type LkCreateInput,
  type LkCreated,
  type LkDefaults,
  type Operator,
  type Warehouse,
} from "../lk-create";
import { orderLabel } from "../schedule";
import { closeWriter, connection, sqlPassword, writerConnection } from "./db";
import { LkResursError, type ComponentStock } from "../lk-resurs";
import { optionalEnv, publicError } from "./env";
import { ROW_COMPONENTS_SQL, ROW_RESURS_SQL, ROW_RESURS_UPDATE_SQL, rowResurs, type ScheduleRow } from "./recalc";

export type Row = Record<string, unknown>;
export type QueryResult = { recordset: Row[]; recordsets: Row[][] };

export type Session = {
  query(text: string, params?: Record<string, number | null>): Promise<QueryResult>;
  batch(text: string): Promise<void>;
};

export type Tx = Session & {
  commit(): Promise<void>;
  rollback(): Promise<void>;
  /** Нулира context_info на същата сесия, след като сървърът е прекратил транзакцията. */
  resetAfterAbort(): Promise<void>;
};

export type LkStore = {
  read: Session;
  begin(): Promise<Tx>;
};

export const ROW_SQL = `
  SELECT r.id, r.idgnm, r.resurs, p.nod, i.nop, zve.idskl AS cehId
  FROM razpad r
  JOIN pro_izd i ON i.id = r.idizd AND i.status_k = 'start'
  JOIN pro_por p ON p.id = i.idpor
  JOIN lis sta ON sta.id = p.idstatus AND sta.vko = 'work_sta' AND sta.ime = 'start'
  JOIN lis zve ON zve.id = r.idzve AND zve.vko = 'work_zveno'
  WHERE r.id = @idrazpad AND r.f_bottom IS NULL
`;

export const CHILDREN_SQL = `
  SELECT COUNT(*) AS children
  FROM razpad r
  JOIN razpad parent ON parent.id = r.idfat
  WHERE r.idfat = @idrazpad
    AND r.f_virtual IS NULL
    AND r.vid <> 'I'
    AND r.idvip <> (SELECT TOP 1 lis.id FROM lis WHERE lis.vko = 'work_vip' AND lis.kod = 'SE')
    AND (
      ISNULL(parent.nopc, '') NOT IN ('1.2', '3')
      OR (parent.nopc = '1.2' AND r.nopc = '1.2.6')
      OR (parent.nopc = '3' AND r.nopc = '3.2')
    )
`;

export const WAREHOUSES_SQL = `
  SELECT skl.id, skl.kod, skl.ime
  FROM skl
  WHERE skl.vko = 'skl'
    AND ISNULL(skl.[out], '') <> CHAR(164)
    AND skl.sort <> 99
  ORDER BY skl.sort, skl.kod, skl.ime
`;

export const MATERIAL_DEFAULT_SQL = `
  SELECT TOP 1 skl.id, skl.kod, skl.ime
  FROM skl
  WHERE skl.vko = 'skl' AND skl.kod = '09'
  ORDER BY skl.id
`;

export const WAREHOUSE_BY_ID_SQL = `
  SELECT skl.id, skl.kod, skl.ime
  FROM skl
  WHERE skl.id = @idskl
`;

export const OPERATORS_SQL = `
  SELECT dom.id, dom.ime
  FROM dom
  WHERE ISNULL(dom.[out], '') <> CHAR(164)
    AND EXISTS (SELECT 1 FROM guard WHERE guard.idopr = dom.id)
  ORDER BY dom.ime
`;

export const OPERATOR_SQL = `
  SELECT dom.id
  FROM dom
  WHERE dom.id = @idusr
    AND ISNULL(dom.[out], '') <> CHAR(164)
    AND EXISTS (SELECT 1 FROM guard WHERE guard.idopr = dom.id)
`;

export const LOCK_SQL = `
  DECLARE @lock int;
  EXEC @lock = sp_getapplock
    @Resource = 'inexerpai_lk_nod',
    @LockMode = 'Exclusive',
    @LockOwner = 'Transaction',
    @LockTimeout = 15000;
  SELECT @lock AS lockResult;
`;

export const LAST_ID_SQL = `
  SELECT MAX(opc.id) AS lastId
  FROM opc
  WHERE opc.vid = '>'
`;

export const RESET_CONTEXT_SQL = "SET CONTEXT_INFO 0x0";

export const CREATE_SQL = `exec usp_elprom_LK_ZGP 'LK', @idusr, null, @idrazpad, @idgnm, @idskl_mat, @idskl_ceh, @kol, null`;

export const CHECK_CREATED_SQL = `
  SELECT opc.id
  FROM opc
  WHERE opc.id = @idopc AND opc.vid = '>' AND opc.idrazpad = @idrazpad
`;

export const TXT_SQL = `
  SET CONTEXT_INFO 0x234;
  BEGIN TRY
  UPDATE opc SET txt = CONCAT(txt, ', ', x.por)
  FROM
  (   SELECT dvi.idopc, por = CONCAT(po.nod, '.', i.nop, ' ', kli.ime, dvi.credat)
      FROM dvi
      LEFT JOIN opc ON opc.id = dvi.idopc
      LEFT JOIN razpad r ON r.id = dvi.idrazpad
      LEFT JOIN pro_izd i ON i.id = ISNULL(dvi.idizd, r.idizd)
      LEFT JOIN pro_por po ON po.id = i.idpor
      LEFT JOIN kli ON kli.id = po.idkli
      WHERE opc.vid = '>' AND dvi.idopc = @idopc
  ) x
  WHERE opc.id = x.idopc AND opc.id = @idopc;
  END TRY
  BEGIN CATCH
    SET CONTEXT_INFO 0x0;
    THROW;
  END CATCH
  SET CONTEXT_INFO 0x0;
`;

function text(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

function warehouse(row: Row): Warehouse {
  return { id: Number(row.id), kod: text(row.kod), ime: text(row.ime) };
}

async function loadRow(session: Session, razpadId: number): Promise<Row> {
  const result = await session.query(ROW_SQL, { idrazpad: razpadId });
  const row = result.recordset[0];
  if (!row) throw new LkCreateError(`Няма стартиран ред razpad ${razpadId}.`, 404);
  return row;
}

async function warehouseChoices(session: Session, row: Row) {
  const list = (await session.query(WAREHOUSES_SQL)).recordset.map(warehouse);
  const matRow = (await session.query(MATERIAL_DEFAULT_SQL)).recordset[0];
  const cehId = finite(row.cehId);
  const cehRow = cehId == null ? undefined : (await session.query(WAREHOUSE_BY_ID_SQL, { idskl: cehId })).recordset[0];
  const keep = (candidate: Row | undefined): number | null => {
    if (!candidate) return null;
    const item = warehouse(candidate);
    if (!item.ime) return null;
    if (!list.some((entry) => entry.id === item.id)) list.push(item);
    return item.id;
  };
  const warehouseMatId = keep(matRow);
  const warehouseCehId = keep(cehRow);
  return { warehouses: list, warehouseMatId, warehouseCehId };
}

export async function loadLkDefaults(store: LkStore, razpadId: number, operatorDefault: number | null): Promise<LkDefaults> {
  const row = await loadRow(store.read, razpadId);
  const kol = defaultKol(row.resurs);
  let maxKol = kol;
  if (maxKol == null) {
    try {
      maxKol = await computeRowResurs(store, razpadId);
    } catch (error) {
      if (!(error instanceof LkResursError)) throw error;
    }
  }
  const eligibleChildren = finite((await store.read.query(CHILDREN_SQL, { idrazpad: razpadId })).recordset[0]?.children) ?? 0;
  const choices = await warehouseChoices(store.read, row);
  const operators: Operator[] = (await store.read.query(OPERATORS_SQL)).recordset.map((item) => ({
    id: Number(item.id),
    ime: text(item.ime),
  }));
  return {
    razpadId,
    idgnm: finite(row.idgnm),
    orderNo: orderLabel(row.nod, row.nop),
    kol,
    maxKol,
    stockWarning: stockWarning(maxKol),
    eligibleChildren,
    noLinesWarning: eligibleChildren === 0,
    ...choices,
    operatorId: operators.some((item) => item.id === operatorDefault) ? operatorDefault : null,
    operators,
  };
}

type SqlErrorLike = { number?: unknown; message?: unknown; code?: unknown; precedingErrors?: unknown; originalError?: unknown };

function sqlErrors(error: unknown): SqlErrorLike[] {
  if (error == null || typeof error !== "object") return [];
  const item = error as SqlErrorLike;
  const preceding = Array.isArray(item.precedingErrors) ? (item.precedingErrors as SqlErrorLike[]) : [];
  const original = item.code === "EABORT" && item.originalError ? sqlErrors(item.originalError) : [];
  return [...original, ...preceding, item];
}

export function closedPeriodError(error: unknown): LkCreateError | null {
  const errors = sqlErrors(error);
  if (!errors.some((item) => item.number === 3609)) return null;
  const detail = errors
    .filter((item) => typeof item.number === "number" && item.number !== 3609 && typeof item.message === "string")
    .map((item) => String(item.message).trim())
    .filter(Boolean)[0];
  const base = "Периодът е приключен. LK не е създадена.";
  return new LkCreateError(detail ? `${base} ${detail}` : base, 409);
}

export async function writeLk(store: LkStore, input: LkCreateInput): Promise<LkCreated> {
  const row = await loadRow(store.read, input.razpadId);
  const { warehouses } = await warehouseChoices(store.read, row);
  if (!warehouses.some((item) => item.id === input.warehouseMatId)) {
    throw new LkCreateError("Склад Материали не е в списъка на складовете.");
  }
  if (!warehouses.some((item) => item.id === input.warehouseCehId)) {
    throw new LkCreateError("Цех не е в списъка на складовете.");
  }
  const operator = await store.read.query(OPERATOR_SQL, { idusr: input.operatorId });
  if (operator.recordset.length === 0) {
    throw new LkCreateError("Операторът не е активен dom запис с права в guard.");
  }

  const tx = await store.begin();
  let created: { id: number; nod: string };
  try {
    const lock = finite((await tx.query(LOCK_SQL)).recordset[0]?.lockResult);
    if (lock == null || lock < 0) throw new LkCreateError("Друга LK се създава в момента. Опитайте отново.", 409);
    const lastId = finite((await tx.query(LAST_ID_SQL)).recordset[0]?.lastId) ?? 0;

    await tx.batch(RESET_CONTEXT_SQL);
    const result = await tx.query(CREATE_SQL, {
      idusr: input.operatorId,
      idrazpad: input.razpadId,
      idgnm: finite(row.idgnm),
      idskl_mat: input.warehouseMatId,
      idskl_ceh: input.warehouseCehId,
      kol: input.kol,
    });
    created = createdFromRecordsets(result.recordsets.length ? result.recordsets : [result.recordset]);
    const check = await tx.query(CHECK_CREATED_SQL, { idopc: created.id, idrazpad: input.razpadId });
    if (created.id <= lastId || check.recordset.length === 0) {
      throw new LkCreateError("usp_elprom_LK_ZGP не създаде нова LK за този ред.", 502);
    }

    await tx.query(TXT_SQL, { idopc: created.id });
    await tx.commit();
  } catch (error) {
    const closed = closedPeriodError(error);
    let aborted = closed != null;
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
    throw closed ?? error;
  }
  return { ok: true, id: created.id, nod: created.nod, razpadId: input.razpadId };
}

async function computeRowResurs(store: LkStore, razpadId: number): Promise<number> {
  const row = (await store.read.query(ROW_RESURS_SQL, { id: razpadId })).recordset[0];
  if (!row) throw new LkCreateError(`Няма стартиран ред razpad ${razpadId}.`, 404);
  const components = (await store.read.query(ROW_COMPONENTS_SQL, { id: razpadId })).recordset;
  return rowResurs(row as unknown as ScheduleRow, components as unknown as ComponentStock[]);
}

export async function recalcRowResurs(store: LkStore, razpadId: number): Promise<number> {
  const resurs = await computeRowResurs(store, razpadId);
  const tx = await store.begin();
  try {
    await tx.query(ROW_RESURS_UPDATE_SQL, { id: razpadId, resurs });
    await tx.commit();
  } catch (error) {
    await tx.batch(RESET_CONTEXT_SQL).catch(() => undefined);
    await tx.rollback().catch(() => undefined);
    await tx.resetAfterAbort().catch(() => undefined);
    throw error;
  }
  return resurs;
}

/** LK вече е записана, затова грешка при преизчислението не отменя отговора. */
export async function writeLkAndRecalc(store: LkStore, input: LkCreateInput): Promise<LkCreated> {
  const created = await writeLk(store, input);
  try {
    return { ...created, resurs: await recalcRowResurs(store, input.razpadId) };
  } catch (error) {
    return { ...created, resurs: null, resursError: publicError(error, sqlPassword()) };
  }
}

export class LkCreateGate {
  private readonly running = new Set<number>();
  private readonly done = new Map<string, { key: string; result: Promise<LkCreated> }>();

  async run(input: LkCreateInput, write: (input: LkCreateInput) => Promise<LkCreated>): Promise<LkCreated> {
    const key = JSON.stringify([input.razpadId, input.kol, input.warehouseMatId, input.warehouseCehId, input.operatorId]);
    if (input.requestId) {
      const previous = this.done.get(input.requestId);
      if (previous) {
        if (previous.key !== key) throw new LkCreateError("Този requestId вече е използван с други данни.", 409);
        return previous.result;
      }
    }
    if (this.running.has(input.razpadId)) {
      throw new LkCreateError("За този ред вече се създава LK.", 409);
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

function session(make: () => sql.Request): Session {
  return {
    async query(statement, params = {}) {
      const request = make();
      for (const [name, value] of Object.entries(params)) request.input(name, sql.Int, value);
      const result = await request.query(statement);
      return {
        recordset: (result.recordset ?? []) as Row[],
        recordsets: (Array.isArray(result.recordsets) ? result.recordsets : []) as Row[][],
      };
    },
    async batch(statement) {
      await make().batch(statement);
    },
  };
}

export async function sqlStore(): Promise<LkStore> {
  const pool = await connection();
  return {
    read: session(() => pool.request()),
    async begin() {
      const writer = await writerConnection();
      const tx = new sql.Transaction(writer);
      await tx.begin();
      return {
        ...session(() => new sql.Request(tx)),
        commit: () => tx.commit(),
        rollback: () => tx.rollback(),
        resetAfterAbort: async () => {
          try {
            await writer.request().batch(RESET_CONTEXT_SQL);
          } catch (error) {
            await closeWriter();
            throw error;
          }
        },
      };
    },
  };
}

let writerQueue: Promise<unknown> = Promise.resolve();

export function oneWriter<T>(task: () => Promise<T>): Promise<T> {
  const next = writerQueue.then(task, task);
  writerQueue = next.catch(() => undefined);
  return next;
}

const gate = new LkCreateGate();

function operatorDefault(): number | null {
  return envOperatorId(optionalEnv("INEX_LK_OPERATOR_ID"));
}

export async function lkDefaults(razpadId: number): Promise<LkDefaults> {
  const fallback = operatorDefault();
  return loadLkDefaults(await sqlStore(), razpadId, fallback);
}

export async function createLk(body: unknown, sessionOperator: number | null = null): Promise<LkCreated> {
  const input = sessionOperator == null
    ? parseLkCreate(body, operatorDefault())
    : parseLkCreate(body, null, sessionOperator);
  return gate.run(input, (next) => oneWriter(async () => writeLkAndRecalc(await sqlStore(), next)));
}
