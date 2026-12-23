import { formatLkCell } from "./lk-resurs";

const bg = new Intl.Collator("bg");

export type RawLine = {
  razpadId: number;
  idgnm: number | null;
  izdId: number;
  vid: string | null;
  nod: unknown;
  nop: unknown;
  pril: unknown;
  spril: unknown;
  client: string | null;
  ime: string | null;
  ozn: string | null;
  productIme: string | null;
  productOzn: string | null;
  grp: string | null;
  dat2: unknown;
  lk: unknown;
  resurs: unknown;
  zgp: unknown;
  nal: unknown;
};

export type ProductRow = {
  izdId: number;
  razpadId: number;
  orderNo: string;
  client: string;
  name: string;
  plan: string;
  due: string | null;
  lk: string;
  zgp: string;
  nal: string;
};

export type DetailSource = {
  razpadId: number;
  orderNo: string;
  client: string;
  product: string;
  plan: string;
  due: string | null;
  lk: string;
  zgp: string;
  nal: string;
};

export type DetailRow = {
  idgnm: number;
  name: string;
  due: string | null;
  plan: string;
  lk: string;
  zgp: string;
  nal: string;
  sources: DetailSource[];
};

export type DetailGroup = {
  name: string;
  rows: DetailRow[];
};

export type WorkshopView = {
  products: ProductRow[];
  groups: DetailGroup[];
};

export function asDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "string") {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return match ? match[1] : null;
  }
  return null;
}

export function earlierDate(left: string | null, right: string | null): string | null {
  if (!left) return right;
  if (!right) return left;
  return left <= right ? left : right;
}

export function displayName(ime: string | null, ozn: string | null): string {
  return [ime?.trim(), ozn?.trim()].filter(Boolean).join(" ");
}

export function orderLabel(nod: unknown, nop: unknown): string {
  const base = nod == null ? "" : String(nod).trim();
  const line = plainNumber(nop);
  if (base && line) return `${base}.${line}`;
  return base || line;
}

export function formatPlan(value: unknown, maximumFractionDigits = 3): string {
  if (value == null || value === "") return "";
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return String(value);
  return new Intl.NumberFormat("bg-BG", { maximumFractionDigits }).format(number);
}

export function formatDue(iso: string | null): string {
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  if (!year || !month || !day) return iso;
  return `${day}.${month}.${year}`;
}

export function buildWorkshop(lines: RawLine[]): WorkshopView {
  const products = new Map<number, ProductAcc>();
  const details = new Map<number, DetailAcc>();

  for (const line of lines) {
    const due = asDate(line.dat2);
    const lk = asQty(line.lk);
    const resurs = asQty(line.resurs);
    const zgp = asQty(line.zgp);
    const nal = asQty(line.nal);
    if (line.vid?.trim() === "I") {
      const existing = products.get(line.izdId);
      if (!existing) {
        products.set(line.izdId, {
          izdId: line.izdId,
          razpadId: line.razpadId,
          orderNo: orderLabel(line.nod, line.nop),
          client: line.client?.trim() ?? "",
          name: displayName(line.ime, line.ozn),
          plan: formatPlan(line.pril),
          due,
          lk,
          resurs,
          zgp,
          nal,
        });
      } else {
        existing.lk = addQty(existing.lk, lk);
        existing.resurs = addQty(existing.resurs, resurs);
        existing.zgp = addQty(existing.zgp, zgp);
        existing.nal = keepQty(existing.nal, nal);
      }
      continue;
    }
    if (line.idgnm == null) continue;
    const current = details.get(line.idgnm);
    const name = displayName(line.ime, line.ozn);
    const grp = line.grp?.trim() ?? "";
    const source: DetailSourceAcc = {
      razpadId: line.razpadId,
      orderNo: orderLabel(line.nod, line.nop),
      client: line.client?.trim() ?? "",
      product: displayName(line.productIme, line.productOzn),
      plan: detailPlanQty(line.pril, line.spril),
      due,
      lk,
      resurs,
      zgp,
      nal,
    };
    if (!current) {
      details.set(line.idgnm, { name, grp, due, lk, resurs, zgp, nal, sources: [source] });
      continue;
    }
    current.due = earlierDate(current.due, due);
    current.lk = addQty(current.lk, lk);
    current.resurs = addQty(current.resurs, resurs);
    current.zgp = addQty(current.zgp, zgp);
    current.nal = keepQty(current.nal, nal);
    current.sources.push(source);
  }

  const groups = new Map<string, DetailRow[]>();
  for (const [idgnm, detail] of details) {
    const rows = groups.get(detail.grp) ?? [];
    rows.push({
      idgnm,
      name: detail.name,
      due: detail.due,
      plan: formatQty(sumPlans(detail.sources)),
      lk: formatLkCell(formatQty(detail.lk), formatQty(detail.resurs)),
      zgp: formatQty(detail.zgp),
      nal: formatQty(detail.nal, 4),
      sources: detail.sources
        .slice()
        .sort(compareSources)
        .map((source) => ({
          razpadId: source.razpadId,
          orderNo: source.orderNo,
          client: source.client,
          product: source.product,
          plan: formatQty(source.plan),
          due: source.due,
          lk: formatLkCell(formatQty(source.lk), formatQty(source.resurs)),
          zgp: formatQty(source.zgp),
          nal: formatQty(source.nal, 4),
        })),
    });
    groups.set(detail.grp, rows);
  }

  const orderedGroups = [...groups.entries()]
    .map(([name, rows]) => ({ name, rows: rows.sort(compareRows) }))
    .sort(compareGroups);

  return {
    products: [...products.values()]
      .sort(compareProducts)
      .map(({ resurs, lk, zgp, nal, ...row }) => ({
        ...row,
        lk: formatLkCell(formatQty(lk), formatQty(resurs)),
        zgp: formatQty(zgp),
        nal: formatQty(nal, 4),
      })),
    groups: orderedGroups,
  };
}

type ProductAcc = Omit<ProductRow, "lk" | "zgp" | "nal"> & {
  lk: number | null;
  resurs: number | null;
  zgp: number | null;
  nal: number | null;
};
type DetailAcc = {
  name: string;
  grp: string;
  due: string | null;
  lk: number | null;
  resurs: number | null;
  zgp: number | null;
  nal: number | null;
  sources: DetailSourceAcc[];
};
type DetailSourceAcc = {
  razpadId: number;
  orderNo: string;
  client: string;
  product: string;
  plan: number | null;
  due: string | null;
  lk: number | null;
  resurs: number | null;
  zgp: number | null;
  nal: number | null;
};

function detailPlanQty(productPlan: unknown, spril: unknown): number | null {
  const plan = asQty(productPlan);
  const cumulative = asQty(spril);
  if (plan == null || cumulative == null) return null;
  return plan * cumulative;
}

function sumPlans(sources: DetailSourceAcc[]): number | null {
  return sources.reduce<number | null>((total, source) => addQty(total, source.plan), null);
}

function asQty(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function addQty(current: number | null, next: number | null): number | null {
  if (next == null) return current;
  return (current ?? 0) + next;
}

function keepQty(current: number | null, next: number | null): number | null {
  return current ?? next;
}

function formatQty(value: number | null, maximumFractionDigits = 3): string {
  return value == null ? "" : formatPlan(value, maximumFractionDigits);
}

function compareProducts(left: ProductAcc, right: ProductAcc): number {
  return compareDue(left.due, right.due) || bg.compare(left.name, right.name) || bg.compare(left.orderNo, right.orderNo);
}

function compareRows(left: DetailRow, right: DetailRow): number {
  return compareDue(left.due, right.due) || bg.compare(left.name, right.name) || left.idgnm - right.idgnm;
}

function compareSources(left: DetailSourceAcc, right: DetailSourceAcc): number {
  return compareDue(left.due, right.due) || bg.compare(left.orderNo, right.orderNo) || left.razpadId - right.razpadId;
}

function compareGroups(left: DetailGroup, right: DetailGroup): number {
  if (!left.name && !right.name) return 0;
  if (!left.name) return 1;
  if (!right.name) return -1;
  return bg.compare(left.name, right.name);
}

function compareDue(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left < right ? -1 : 1;
}

function plainNumber(value: unknown): string {
  if (value == null || value === "") return "";
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return String(value).trim();
  return String(number);
}
