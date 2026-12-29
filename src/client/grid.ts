import { formatDue, type DetailGroup, type DetailRow, type ProductRow, type WorkshopView } from "../schedule";

export const DETAIL_COLUMNS = ["razpad", "detail", "client", "product", "due", "plan", "lk", "zgp", "nal"] as const;
export const PRODUCT_COLUMNS = ["razpad", "order", "client", "product", "plan", "due", "lk", "zgp", "nal"] as const;

export type DetailColumn = (typeof DETAIL_COLUMNS)[number];
export type ProductColumn = (typeof PRODUCT_COLUMNS)[number];
export type GridColumn = DetailColumn | ProductColumn;

export type GridRow = {
  key: string;
  table: string;
  kind: "product" | "detail" | "order";
  label: string;
  columns: readonly GridColumn[];
};

export type MarkState = {
  kind: "cell" | "row";
  keys: string[];
  anchor: string | null;
};

export const emptyMarks: MarkState = { kind: "cell", keys: [], anchor: null };

const columnNames: Record<GridColumn, string> = {
  razpad: "razpad.id",
  detail: "Детайл",
  order: "Поръчка",
  client: "Клиент",
  product: "Изделие",
  due: "Срок",
  plan: "План",
  lk: "LK",
  zgp: "ZGP",
  nal: "Наличност",
};

export function columnLabel(column: GridColumn): string {
  return columnNames[column];
}

export function cellKey(rowKey: string, column: GridColumn): string {
  return `${rowKey}:${column}`;
}

export function matchesQuery(query: string, values: string[]): boolean {
  const needle = query.trim().toLocaleLowerCase("bg");
  if (!needle) return true;
  return values.some((value) => value.toLocaleLowerCase("bg").includes(needle));
}

export function summedRazpadId(row: DetailRow): string {
  const ids = new Set(row.sources.map((source) => source.razpadId));
  return ids.size === 1 ? String(row.sources[0]!.razpadId) : "";
}

export function lkTargetId(view: { products: ProductRow[]; groups: DetailGroup[] }, rowKey: string): number | null {
  const [kind, raw] = rowKey.split("-");
  const id = Number(raw);
  if (!Number.isInteger(id)) return null;
  if (kind === "p") return view.products.find((row) => row.izdId === id)?.razpadId ?? null;
  if (kind === "s") return id;
  if (kind === "d") {
    for (const group of view.groups) {
      const row = group.rows.find((item) => item.idgnm === id);
      if (row) {
        const single = summedRazpadId(row);
        return single ? Number(single) : null;
      }
    }
  }
  return null;
}

function productValues(row: ProductRow): string[] {
  return [String(row.razpadId), row.orderNo, row.client, row.name, row.plan, formatDue(row.due), row.lk, row.zgp, row.nal];
}

function detailValues(row: DetailRow): string[] {
  return [summedRazpadId(row), row.name, formatDue(row.due), row.plan, row.lk, row.zgp, row.nal];
}

function orderValues(source: DetailRow["sources"][number]): string[] {
  return [
    String(source.razpadId),
    source.orderNo,
    source.client,
    source.product,
    formatDue(source.due),
    source.plan,
    source.lk,
    source.zgp,
    source.nal,
  ];
}

export function filterWorkshop(view: WorkshopView, query: string): WorkshopView {
  if (!query.trim()) return view;
  const products = view.products.filter((row) => matchesQuery(query, productValues(row)));
  const groups = view.groups
    .map((group) => ({
      ...group,
      rows: group.rows.flatMap((row) => {
        if (matchesQuery(query, detailValues(row))) return [row];
        const sources = row.sources.filter((source) => matchesQuery(query, orderValues(source)));
        if (sources.length === 0) return [];
        return [{ ...row, sources }];
      }),
    }))
    .filter((group) => group.rows.length > 0);
  return { products, groups };
}

export function productRows(products: ProductRow[]): GridRow[] {
  return products.map((row) => ({
    key: `p-${row.izdId}`,
    table: "products",
    kind: "product" as const,
    label: `поръчка ${row.orderNo}`,
    columns: PRODUCT_COLUMNS,
  }));
}

export function detailRows(group: DetailGroup, index: number): GridRow[] {
  const table = `details-${index}`;
  return group.rows.flatMap((row) => [
    {
      key: `d-${row.idgnm}`,
      table,
      kind: "detail" as const,
      label: row.name,
      columns: ["razpad", "detail", "due", "plan", "lk", "zgp", "nal"] as const,
    },
    ...row.sources.map((source) => ({
      key: `s-${source.razpadId}`,
      table,
      kind: "order" as const,
      label: `поръчка ${source.orderNo}`,
      columns: DETAIL_COLUMNS,
    })),
  ]);
}

function columnSpan(row: GridRow, column: GridColumn): GridColumn[] {
  if (row.kind === "detail" && column === "detail") return ["detail", "client", "product"];
  return [column];
}

function rangeKeys(rows: GridRow[], anchorKey: string, targetKey: string, kind: "cell" | "row"): string[] {
  if (kind === "row") {
    const anchor = rows.findIndex((row) => row.key === anchorKey);
    const target = rows.findIndex((row) => row.key === targetKey);
    if (anchor < 0 || target < 0) return [targetKey];
    const [from, to] = anchor < target ? [anchor, target] : [target, anchor];
    return rows.slice(from, to + 1).map((row) => row.key);
  }
  const [anchorRowKey, anchorColumn] = splitCell(anchorKey);
  const [targetRowKey, targetColumn] = splitCell(targetKey);
  const anchorIndex = rows.findIndex((row) => row.key === anchorRowKey);
  const targetIndex = rows.findIndex((row) => row.key === targetRowKey);
  const anchorRow = rows[anchorIndex];
  const targetRow = rows[targetIndex];
  if (!anchorRow || !targetRow || !anchorColumn || !targetColumn) return [targetKey];
  const columns = anchorRow.table === "products" ? PRODUCT_COLUMNS : DETAIL_COLUMNS;
  const anchorSpan = columnSpan(anchorRow, anchorColumn).map((column) => columns.indexOf(column as never));
  const targetSpan = columnSpan(targetRow, targetColumn).map((column) => columns.indexOf(column as never));
  const indexes = [...anchorSpan, ...targetSpan].filter((index) => index >= 0);
  const fromCol = Math.min(...indexes);
  const toCol = Math.max(...indexes);
  const [fromRow, toRow] = anchorIndex < targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
  const keys: string[] = [];
  for (const row of rows.slice(fromRow, toRow + 1)) {
    for (const column of row.columns) {
      const span = columnSpan(row, column).map((item) => columns.indexOf(item as never));
      if (span.some((index) => index >= fromCol && index <= toCol)) keys.push(cellKey(row.key, column));
    }
  }
  return keys;
}

export function restoredMarks(marks: MarkState, rows: GridRow[]): MarkState {
  const visible = new Set(rows.map((row) => row.key));
  const keys = marks.keys.filter((key) => visible.has(marks.kind === "row" ? key : splitCell(key)[0]));
  if (keys.length === 0) return emptyMarks;
  return { kind: marks.kind, keys, anchor: marks.anchor && keys.includes(marks.anchor) ? marks.anchor : keys[0]! };
}

export function splitCell(key: string): [string, GridColumn | null] {
  const cut = key.lastIndexOf(":");
  if (cut < 0) return [key, null];
  return [key.slice(0, cut), key.slice(cut + 1) as GridColumn];
}

export function applyMark(
  current: MarkState,
  rows: GridRow[],
  target: { kind: "cell" | "row"; key: string },
  gesture: { ctrl: boolean; shift: boolean },
): MarkState {
  const tableRows = rows.filter((row) => {
    const rowKey = target.kind === "cell" ? splitCell(target.key)[0] : target.key;
    const clicked = rows.find((item) => item.key === rowKey);
    return clicked != null && row.table === clicked.table;
  });
  if (gesture.shift && current.anchor && current.kind === target.kind) {
    return {
      kind: target.kind,
      anchor: current.anchor,
      keys: rangeKeys(tableRows, current.anchor, target.key, target.kind),
    };
  }
  if (gesture.ctrl && current.kind === target.kind) {
    const keys = current.keys.includes(target.key)
      ? current.keys.filter((key) => key !== target.key)
      : [...current.keys, target.key];
    return { kind: target.kind, keys, anchor: target.key };
  }
  return { kind: target.kind, keys: [target.key], anchor: target.key };
}

export function markSummary(marks: MarkState, rows: GridRow[]): string {
  if (marks.keys.length === 0) return "";
  if (marks.kind === "row") {
    const labels = marks.keys.map((key) => rows.find((row) => row.key === key)?.label ?? key);
    return marks.keys.length === 1 ? `Маркиран ред: ${labels[0]}` : `Маркирани редове: ${labels.join(", ")}`;
  }
  const labels = marks.keys.map((key) => {
    const [rowKey, column] = splitCell(key);
    const row = rows.find((item) => item.key === rowKey);
    const name = column ? columnLabel(column) : "";
    return `${row?.label ?? rowKey} · ${name}`;
  });
  return marks.keys.length === 1 ? `Маркирана клетка: ${labels[0]}` : `Маркирани клетки: ${labels.join(", ")}`;
}
