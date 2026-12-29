/** Създаване на ZGP за един razpad.id по поведението на work_5.cpp и решенията на потребителя. */

import { LkCreateError, positiveInt } from "./lk-create";
import type { Operator, Warehouse } from "./lk-create";

export const PRODUCT_GP_WAREHOUSE_ID = 1000000025;

export type ZgpDefaults = {
  razpadId: number;
  idgnm: number | null;
  vid: string;
  orderNo: string;
  lk: number;
  zgp: number;
  kol: number;
  maxKol: number;
  warnings: string[];
  warehouseGpId: number | null;
  warehouses: Warehouse[];
  operatorId: number | null;
  operators: Operator[];
};

export type ZgpCreateInput = {
  razpadId: number;
  kol: number;
  warehouseGpId: number;
  warehouseRsrId: number;
  operatorId: number;
  requestId: string | null;
};

export type ZgpCreated = {
  ok: true;
  id: number;
  nod: string;
  razpadId: number;
  resurs?: number | null;
  resursError?: string;
};

/** Остатъкът е показаното LK (генерираното) минус показаното ZGP, не под нула. */
export function zgpRemainder(lk: unknown, zgp: unknown): number {
  const left = Number(lk ?? 0);
  const right = Number(zgp ?? 0);
  const a = Number.isFinite(left) ? left : 0;
  const b = Number.isFinite(right) ? right : 0;
  return Math.max(0, a - b);
}

export function zgpWarnings(input: { vid: string; lk: number; stock: number | null; missingChildLk: boolean }): string[] {
  const warnings: string[] = [];
  if (input.lk === 0) warnings.push("Липсва ЛК! Стартирай ЛК и след това ZGP!");
  if (input.missingChildLk) {
    warnings.push(input.vid === "I" ? "Отчет на Двигател - Липсва ОТЧЕТ на 1.2 или 3 !" : "Липсва ЛК за 1.2 или 3 !");
  }
  if (input.stock != null && input.stock <= 0) warnings.push(`Липсва наличност - ${input.stock}`);
  return warnings;
}

export function parseZgpCreate(body: unknown, fallbackOperator: number | null, sessionOperator: number | null = null): ZgpCreateInput {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    throw new LkCreateError("Очаква се JSON обект.");
  }
  const data = body as Record<string, unknown>;
  if (data.confirm !== true) {
    throw new LkCreateError("Създаването на ZGP иска изрично потвърждение confirm: true.");
  }
  const razpadId = positiveInt(data.razpadId, "razpad.id");
  const kol = positiveInt(data.kol, "Количество");
  const warehouseGpId = positiveInt(data.warehouseGpId, "Склад ГП");
  const warehouseRsrId = positiveInt(data.warehouseRsrId, "RSR цех");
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
  return { razpadId, kol, warehouseGpId, warehouseRsrId, operatorId, requestId };
}
