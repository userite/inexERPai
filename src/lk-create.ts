/** Създаване на LK за един razpad.id по поведението на work_5.cpp. */

export const SQL_INT_MAX = 2147483647;

export class LkCreateError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "LkCreateError";
  }
}

export type Warehouse = { id: number; kod: string; ime: string };
export type Operator = { id: number; ime: string };

export type LkDefaults = {
  razpadId: number;
  idgnm: number | null;
  orderNo: string;
  kol: number | null;
  maxKol: number | null;
  stockWarning: boolean;
  eligibleChildren: number;
  noLinesWarning: boolean;
  warehouseMatId: number | null;
  warehouseCehId: number | null;
  operatorId: number | null;
  warehouses: Warehouse[];
  operators: Operator[];
};

export type LkCreateInput = {
  razpadId: number;
  kol: number;
  warehouseMatId: number;
  warehouseCehId: number;
  operatorId: number;
  requestId: string | null;
};

export type LkCreated = {
  ok: true;
  id: number;
  nod: string;
  razpadId: number;
};

export function positiveInt(value: unknown, label: string): number {
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number <= 0 || number > SQL_INT_MAX) {
    throw new LkCreateError(`${label} трябва да е положително цяло число.`);
  }
  return number;
}

export function envOperatorId(raw: string): number | null {
  if (!raw.trim()) return null;
  try {
    return positiveInt(raw, "INEX_LK_OPERATOR_ID");
  } catch {
    throw new LkCreateError("INEX_LK_OPERATOR_ID трябва да е положително цяло dom.id.", 500);
  }
}

export function defaultKol(productPlan: unknown, razpadPril: unknown, vid: unknown = null): number | null {
  const plan = finite(productPlan);
  const pril = finite(razpadPril);
  if (plan != null && razpadPril == null && String(vid ?? "").trim() === "I") return plan;
  if (plan == null || pril == null) return null;
  return Math.round(plan * pril * 1000) / 1000;
}

export function initialOperator(remembered: string | null, operators: Operator[], fallback: number | null): number | null {
  const id = remembered && /^\d+$/.test(remembered) ? Number(remembered) : null;
  if (id != null && operators.some((item) => item.id === id)) return id;
  return fallback;
}

export function stockWarning(maxKol: number | null): boolean {
  return maxKol == null || maxKol <= 0;
}

export function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parseLkCreate(body: unknown, fallbackOperator: number | null, sessionOperator: number | null = null): LkCreateInput {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    throw new LkCreateError("Очаква се JSON обект.");
  }
  const data = body as Record<string, unknown>;
  if (data.confirm !== true) {
    throw new LkCreateError("Създаването на LK иска изрично потвърждение confirm: true.");
  }
  const razpadId = positiveInt(data.razpadId, "razpad.id");
  const kol = positiveInt(data.kol, "Количество");
  const warehouseMatId = positiveInt(data.warehouseMatId, "Склад Материали");
  const warehouseCehId = positiveInt(data.warehouseCehId, "Цех");
  const operator = sessionOperator ?? (data.operatorId == null || data.operatorId === "" ? fallbackOperator : data.operatorId);
  if (operator == null) throw new LkCreateError("Операторът е задължителен.");
  const operatorId = positiveInt(operator, "Оператор");
  let requestId: string | null = null;
  if (data.requestId != null && data.requestId !== "") {
    if (typeof data.requestId !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(data.requestId)) {
      throw new LkCreateError("requestId трябва да е текст от 8 до 64 знака.");
    }
    requestId = data.requestId;
  }
  return { razpadId, kol, warehouseMatId, warehouseCehId, operatorId, requestId };
}

export function createdFromRecordsets(recordsets: unknown[]): { id: number; nod: string } {
  for (let index = recordsets.length - 1; index >= 0; index -= 1) {
    const rows = recordsets[index];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const row = rows[0] as Record<string, unknown>;
    if (!row || !("id" in row) || !("nod" in row)) continue;
    const id = finite(row.id);
    if (id == null || !Number.isInteger(id) || id <= 0 || row.nod == null || String(row.nod).trim() === "") {
      throw new LkCreateError("usp_elprom_LK_ZGP не върна id и nod на новата LK.", 502);
    }
    return { id, nod: String(row.nod).trim() };
  }
  throw new LkCreateError("usp_elprom_LK_ZGP не върна id и nod на новата LK.", 502);
}
