import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { formatDue, formatPlan, type DetailGroup, type DetailRow, type ProductRow } from "../schedule";
import type { LkCreated, Operator } from "../lk-create";
import type { ZgpCreated } from "../zgp-create";
import { loadSession, OperatorLogin } from "./OperatorLogin";
import { LkCreateDialog } from "./LkCreateDialog";
import { ZgpCreateDialog } from "./ZgpCreateDialog";
import {
  applyMark,
  cellKey,
  columnLabel,
  detailRows,
  emptyMarks,
  filterWorkshop,
  lkTargetId,
  markSummary,
  productRows,
  restoredMarks,
  splitCell,
  summedRazpadId,
  type GridColumn,
  type GridRow,
  type MarkState,
} from "./grid";

type Workshop = { id: number; name: string };
type View = { products: ProductRow[]; groups: DetailGroup[] };
type ComponentBreakdown = {
  id: number;
  idgnm: number | null;
  pril: number | null;
  nal: number | null;
  units: number | null;
  skipped: boolean;
};
type LkBreakdown = {
  plan: number | null;
  generated: number;
  remainder: number | null;
  components: ComponentBreakdown[];
};
type BreakdownView = { rows: Record<string, LkBreakdown> };
type MenuState = { x: number; y: number; column: "lk" | "zgp"; label: string; razpadId: number | null; rowKey: string };
type RestoreState = { workshop: number | null; marks: MarkState; x: number; y: number; rowKey: string; top: number | null };
type DialogState = "lk-review" | "zgp-review" | null;

export function App() {
  const [workshops, setWorkshops] = useState<Workshop[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingView, setLoadingView] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [marks, setMarks] = useState<MarkState>(emptyMarks);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [lkTarget, setLkTarget] = useState<number | null>(null);
  const [zgpTarget, setZgpTarget] = useState<number | null>(null);
  const lkRow = useRef("");
  const restore = useRef<RestoreState | null>(null);
  const [createdLk, setCreatedLk] = useState<LkCreated | null>(null);
  const [createdZgp, setCreatedZgp] = useState<ZgpCreated | null>(null);
  const [toastTop, setToastTop] = useState(false);
  const [operator, setOperator] = useState<Operator | null>(null);

  useEffect(() => {
    let cancel = false;
    loadSession()
      .then((next) => {
        if (!cancel) setOperator(next);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);
  const [recalculating, setRecalculating] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [breakdown, setBreakdown] = useState<BreakdownView | null>(null);
  const [loadingBreakdown, setLoadingBreakdown] = useState(false);

  useEffect(() => {
    let cancel = false;
    setLoadingList(true);
    fetch("/api/workshops")
      .then(readJson<Workshop[]>)
      .then((rows) => {
        if (cancel) return;
        setWorkshops(rows);
        setSelected((current) => {
          if (current != null && rows.some((shop) => shop.id === current)) return current;
          return rows[0]?.id ?? null;
        });
        setError("");
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(message(reason));
      })
      .finally(() => {
        if (!cancel) setLoadingList(false);
      });
    return () => {
      cancel = true;
    };
  }, [reloadToken]);

  useEffect(() => {
    if (selected == null) return;
    let cancel = false;
    setLoadingView(true);
    fetch(`/api/workshops/${selected}`)
      .then(readJson<View>)
      .then((next) => {
        if (cancel) return;
        setView(next);
        setError("");
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(message(reason));
      })
      .finally(() => {
        if (!cancel) setLoadingView(false);
      });
    return () => {
      cancel = true;
    };
  }, [selected, reloadToken]);

  useEffect(() => {
    if (restore.current && restore.current.workshop !== selected) restore.current = null;
    setMarks(emptyMarks);
    setMenu(null);
    setDialog(null);
    setLkTarget(null);
    setZgpTarget(null);
    setBreakdown(null);
  }, [selected, reloadToken]);

  useEffect(() => {
    if (!showBreakdown || selected == null) return;
    let cancel = false;
    setLoadingBreakdown(true);
    fetch(`/api/workshops/${selected}/breakdown`)
      .then(readJson<BreakdownView>)
      .then((next) => {
        if (cancel) return;
        setBreakdown(next);
        setError("");
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setBreakdown(null);
          setError(message(reason));
        }
      })
      .finally(() => {
        if (!cancel) setLoadingBreakdown(false);
      });
    return () => {
      cancel = true;
    };
  }, [showBreakdown, selected, reloadToken]);

  useEffect(() => {
    function close(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMenu(null);
      setDialog(null);
    }
    window.addEventListener("keydown", close);
    window.addEventListener("click", closeMenu);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("click", closeMenu);
    };
  }, []);

  function closeMenu() {
    setMenu(null);
  }

  const current = workshops.find((shop) => shop.id === selected);
  const busy = loadingList || loadingView || recalculating || loadingBreakdown;
  const shown = useMemo(() => (view ? filterWorkshop(view, query) : null), [view, query]);
  const summedIds = useMemo(() => {
    const ids = new Map<number, string>();
    for (const group of view?.groups ?? []) {
      for (const row of group.rows) ids.set(row.idgnm, summedRazpadId(row));
    }
    return ids;
  }, [view]);
  const gridRows = useMemo(() => {
    if (!shown) return [];
    return [
      ...productRows(shown.products),
      ...shown.groups.flatMap((group, index) => detailRows(group, index)),
    ];
  }, [shown]);

  const scrollBack = useRef<RestoreState | null>(null);
  useLayoutEffect(() => {
    const saved = restore.current;
    if (!saved || loadingView) return;
    restore.current = null;
    if (saved.workshop !== selected || error) return;
    const next = restoredMarks(saved.marks, gridRows);
    if (next === emptyMarks) {
      window.scrollTo(saved.x, saved.y);
      return;
    }
    scrollBack.current = saved;
    setMarks(next);
  }, [loadingView, selected, error, gridRows]);

  useLayoutEffect(() => {
    const saved = scrollBack.current;
    if (!saved) return;
    scrollBack.current = null;
    if (saved.workshop !== selected) return;
    window.scrollTo(saved.x, saved.y);
    const cell = document.querySelector(`td[data-row="${saved.rowKey}"]`);
    if (cell && saved.top != null) window.scrollBy(0, cell.getBoundingClientRect().top - saved.top);
  }, [selected, marks]);

  async function recalculate() {
    setRecalculating(true);
    setError("");
    try {
      await readJson(await fetch("/api/workshops/recalculate", { method: "POST" }));
      setReloadToken((token) => token + 1);
    } catch (reason: unknown) {
      setError(message(reason));
    } finally {
      setRecalculating(false);
    }
  }

  function markCell(event: MouseEvent, rowKey: string, column: GridColumn) {
    const key = cellKey(rowKey, column);
    const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (plain && marks.kind === "cell" && marks.keys.length === 1 && marks.keys[0] === key) {
      setMarks(applyMark(emptyMarks, gridRows, { kind: "row", key: rowKey }, { ctrl: false, shift: false }));
      return;
    }
    const rowGesture = marks.kind === "row" && (event.ctrlKey || event.metaKey || event.shiftKey);
    setMarks(
      applyMark(
        marks,
        gridRows,
        { kind: rowGesture ? "row" : "cell", key: rowGesture ? rowKey : key },
        { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey },
      ),
    );
  }

  function openMenu(event: MouseEvent, rowKey: string, column: GridColumn, label: string) {
    event.preventDefault();
    const key = cellKey(rowKey, column);
    setMarks({ kind: "cell", keys: [key], anchor: key });
    if (column === "lk" || column === "zgp") {
      const razpadId = view ? lkTargetId(view, rowKey) : null;
      const width = 240;
      const height = razpadId == null ? 150 : 108;
      setMenu({
        x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
        y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
        column,
        label: `${label} · ${columnLabel(column)}`,
        razpadId,
        rowKey,
      });
    } else {
      setMenu(null);
    }
  }

  return (
    <div className="app">
      <header>
        <div>
          <p className="mark">inexERPai</p>
          <h1>План-график</h1>
        </div>
      </header>
      <div className="frame">
        <nav aria-label="Звена">
          <p className="nav-title">Звена</p>
          {loadingList ? <p className="muted">Зареждане…</p> : null}
          {workshops.map((shop) => (
            <button
              key={shop.id}
              type="button"
              aria-current={shop.id === selected ? "true" : undefined}
              onClick={() => { setCreatedLk(null); setCreatedZgp(null); setSelected(shop.id); }}
            >
              {shop.name}
            </button>
          ))}
          <div className="actions">
            <button
              className="recalc"
              type="button"
              aria-pressed={showBreakdown}
              disabled={recalculating}
              onClick={() => setShowBreakdown((open) => !open)}
            >
              {showBreakdown ? "Скрий сметката" : "Покажи сметката"}
            </button>
            <button
              className="recalc"
              type="button"
              disabled={busy}
              onClick={() => void recalculate()}
            >
              Преизчисли
            </button>
            <OperatorLogin operator={operator} onChange={setOperator} />
          </div>
        </nav>
        <main>
          {error ? <p className="error">{error}</p> : null}
          {createdLk ? (
            <div className={toastTop ? "lk-success top" : "lk-success"} role="status">
              <span>
                Създадена е LK {createdLk.nod} за razpad.id {createdLk.razpadId}.
                {createdLk.resurs != null ? ` Ново +LK: ${formatPlan(createdLk.resurs)}.` : ""}
                {createdLk.resursError ? ` +LK не е преизчислено: ${createdLk.resursError} Натиснете Преизчисли.` : ""}
              </span>
              <button type="button" aria-label="Затвори съобщението" onClick={() => setCreatedLk(null)}>×</button>
            </div>
          ) : null}
          {createdZgp ? (
            <div className={toastTop ? "lk-success top" : "lk-success"} role="status">
              <span>
                Създаден е ZGP {createdZgp.nod} за razpad.id {createdZgp.razpadId}.
                {createdZgp.resurs != null ? ` Ново +LK: ${formatPlan(createdZgp.resurs)}.` : ""}
                {createdZgp.resursError ? ` +LK не е преизчислено: ${createdZgp.resursError} Натиснете Преизчисли.` : ""}
              </span>
              <button type="button" aria-label="Затвори съобщението" onClick={() => setCreatedZgp(null)}>×</button>
            </div>
          ) : null}
          {current ? <h2>{current.name}</h2> : null}
          {current ? (
            <label className="search">
              Търсене
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setMarks(emptyMarks);
                  setMenu(null);
                }}
                placeholder="Една стойност във всички колони"
              />
            </label>
          ) : null}
          {marks.keys.length > 0 ? <p className="muted mark-status">{markSummary(marks, gridRows)}</p> : null}
          {loadingView ? <p className="muted">Зареждане…</p> : null}
          {shown && !loadingView ? (
            <Schedule
              view={shown}
              summedIds={summedIds}
              query={query}
              marks={marks}
              breakdown={showBreakdown ? breakdown : null}
              loadingBreakdown={showBreakdown && loadingBreakdown}
              onMarkCell={markCell}
              onCellMenu={openMenu}
            />
          ) : null}
        </main>
      </div>
      {menu ? (
        <div
          className="menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <p>{menu.label}</p>
          {menu.column === "lk" ? (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={menu.razpadId == null}
                aria-describedby={menu.razpadId == null ? "lk-menu-hint" : undefined}
                onClick={() => { lkRow.current = menu.rowKey; setCreatedLk(null); setCreatedZgp(null); setLkTarget(menu.razpadId); setMenu(null); }}
              >
                Създай нова LK
              </button>
              {menu.razpadId == null ? (
                <p id="lk-menu-hint">Изберете ред на една поръчка под този детайл.</p>
              ) : null}
              <button type="button" role="menuitem" onClick={() => { setDialog("lk-review"); setMenu(null); }}>
                Преглед на LK
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={menu.razpadId == null}
                aria-describedby={menu.razpadId == null ? "zgp-menu-hint" : undefined}
                onClick={() => { lkRow.current = menu.rowKey; setCreatedLk(null); setCreatedZgp(null); setZgpTarget(menu.razpadId); setMenu(null); }}
              >
                Нов отчет
              </button>
              {menu.razpadId == null ? (
                <p id="zgp-menu-hint">Изберете ред на една поръчка под този детайл.</p>
              ) : null}
              <button type="button" role="menuitem" onClick={() => { setDialog("zgp-review"); setMenu(null); }}>
                Преглед на отчети
              </button>
            </>
          )}
        </div>
      ) : null}
      {dialog ? <ScheduleDialog dialog={dialog} onClose={() => setDialog(null)} /> : null}
      {lkTarget != null ? (
        <LkCreateDialog
          razpadId={lkTarget}
          sessionOperator={operator}
          onClose={() => setLkTarget(null)}
          onCreated={(created) => {
            const rowKey = lkRow.current;
            const cell = document.querySelector(`td[data-row="${rowKey}"]`);
            const saved: RestoreState = {
              workshop: selected,
              marks: marks.keys.some((key) => splitCell(key)[0] === rowKey || key === rowKey)
                ? marks
                : { kind: "cell", keys: [cellKey(rowKey, "lk")], anchor: cellKey(rowKey, "lk") },
              x: window.scrollX,
              y: window.scrollY,
              rowKey,
              top: cell ? cell.getBoundingClientRect().top : null,
            };
            restore.current = saved;
            setToastTop(saved.top != null && saved.top > window.innerHeight / 2);
            setLoadingView(true);
            setLkTarget(null);
            setCreatedLk(created);
            setReloadToken((token) => token + 1);
          }}
        />
      ) : null}
      {zgpTarget != null ? (
        <ZgpCreateDialog
          razpadId={zgpTarget}
          sessionOperator={operator}
          onClose={() => setZgpTarget(null)}
          onCreated={(created) => {
            const rowKey = lkRow.current;
            const cell = document.querySelector(`td[data-row="${rowKey}"]`);
            const zgpCell = cellKey(rowKey, "zgp");
            const saved: RestoreState = {
              workshop: selected,
              marks: { kind: "cell", keys: [zgpCell], anchor: zgpCell },
              x: window.scrollX,
              y: window.scrollY,
              rowKey,
              top: cell ? cell.getBoundingClientRect().top : null,
            };
            restore.current = saved;
            setToastTop(saved.top != null && saved.top > window.innerHeight / 2);
            setLoadingView(true);
            setZgpTarget(null);
            setCreatedZgp(created);
            setReloadToken((token) => token + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function ScheduleDialog({ dialog, onClose }: { dialog: Exclude<DialogState, null>; onClose: () => void }) {
  const title = dialog === "lk-review" ? "Преглед на LK" : "Преглед на отчети ZGP";
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="schedule-dialog-title">{title}</h2>
        <p>Данните ще бъдат зададени по-късно.</p>
        <button className="recalc" type="button" onClick={onClose}>Затвори</button>
      </div>
    </div>
  );
}

function Schedule({
  view,
  summedIds,
  query,
  marks,
  breakdown,
  loadingBreakdown,
  onMarkCell,
  onCellMenu,
}: {
  view: View;
  summedIds: Map<number, string>;
  query: string;
  marks: MarkState;
  breakdown: BreakdownView | null;
  loadingBreakdown: boolean;
  onMarkCell: (event: MouseEvent, rowKey: string, column: GridColumn) => void;
  onCellMenu: (event: MouseEvent, rowKey: string, column: GridColumn, label: string) => void;
}) {
  if (view.products.length === 0 && view.groups.length === 0) {
    return <p className="muted">{query.trim() ? "Няма редове за това търсене." : "Няма редове за това звено."}</p>;
  }
  return (
    <>
      {view.products.length > 0 ? (
        <section>
          <h3>Изделия</h3>
          <table>
            <thead>
              <tr>
                <th className="razpad">razpad.id</th>
                <th>Поръчка</th>
                <th>Клиент</th>
                <th>Изделие</th>
                <th className="num">План</th>
                <th className="due">Срок</th>
                <th className="num">LK</th>
                <th className="num">ZGP</th>
                <th className="num">Наличност</th>
              </tr>
            </thead>
            <tbody>
              {view.products.map((row) => {
                const key = `p-${row.izdId}`;
                const label = `поръчка ${row.orderNo}`;
                return (
                  <Fragment key={row.izdId}>
                    <tr className={rowClass(marks, key)}>
                      <GridCell rowKey={key} column="razpad" label={label} marks={marks} className="razpad" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {String(row.razpadId)}
                      </GridCell>
                      <GridCell rowKey={key} column="order" label={label} marks={marks} onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.orderNo}
                      </GridCell>
                      <GridCell rowKey={key} column="client" label={label} marks={marks} onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.client}
                      </GridCell>
                      <GridCell rowKey={key} column="product" label={label} marks={marks} onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.name}
                      </GridCell>
                      <GridCell rowKey={key} column="plan" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.plan}
                      </GridCell>
                      <GridCell rowKey={key} column="due" label={label} marks={marks} className="due" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {formatDue(row.due)}
                      </GridCell>
                      <GridCell rowKey={key} column="lk" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.lk}
                      </GridCell>
                      <GridCell rowKey={key} column="zgp" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.zgp}
                      </GridCell>
                      <GridCell rowKey={key} column="nal" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                        {row.nal}
                      </GridCell>
                    </tr>
                    {breakdown || loadingBreakdown ? (
                      <BreakdownRow
                        columns={9}
                        breakdown={breakdown?.rows[String(row.razpadId)]}
                        loading={loadingBreakdown}
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}
      {view.groups.map((group, index) => (
        <section key={group.name || "none"}>
          {group.name ? <h3>{group.name}</h3> : null}
          <table className="details">
            <colgroup>
              <col className="col-razpad" />
              <col className="col-name" />
              <col className="col-client" />
              <col className="col-product" />
              <col className="col-due" />
              <col className="col-num" />
              <col className="col-num" />
              <col className="col-num" />
              <col className="col-stock" />
            </colgroup>
            <thead>
              <tr>
                <th className="razpad">razpad.id</th>
                <th>Детайл</th>
                <th>Клиент</th>
                <th>Изделие</th>
                <th className="due">Срок</th>
                <th className="num">План</th>
                <th className="num">LK</th>
                <th className="num">ZGP</th>
                <th className="num">Наличност</th>
              </tr>
            </thead>
            <tbody>
              {group.rows.map((row) => (
                <DetailRows
                  key={row.idgnm}
                  row={row}
                  razpadId={summedIds.get(row.idgnm) ?? ""}
                  marks={marks}
                  rowKey={`d-${row.idgnm}`}
                  breakdown={breakdown}
                  loadingBreakdown={loadingBreakdown}
                  onMarkCell={onMarkCell}
                  onCellMenu={onCellMenu}
                />
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

function DetailRows({
  row,
  razpadId,
  rowKey,
  marks,
  breakdown,
  loadingBreakdown,
  onMarkCell,
  onCellMenu,
}: {
  row: DetailRow;
  razpadId: string;
  rowKey: string;
  marks: MarkState;
  breakdown: BreakdownView | null;
  loadingBreakdown: boolean;
  onMarkCell: (event: MouseEvent, rowKey: string, column: GridColumn) => void;
  onCellMenu: (event: MouseEvent, rowKey: string, column: GridColumn, label: string) => void;
}) {
  return (
    <>
      <tr className={`${rowClass(marks, rowKey)} sum`.trim()}>
        <GridCell rowKey={rowKey} column="razpad" label={row.name} marks={marks} className="razpad" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
          {razpadId}
        </GridCell>
        <GridCell
          rowKey={rowKey}
          column="detail"
          label={row.name}
          marks={marks}
          colSpan={3}
          onMarkCell={onMarkCell}
          onCellMenu={onCellMenu}
        >
          {row.name}
        </GridCell>
        <GridCell rowKey={rowKey} column="due" label={row.name} marks={marks} className="due" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
          {formatDue(row.due)}
        </GridCell>
        <GridCell rowKey={rowKey} column="plan" label={row.name} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
          {row.plan}
        </GridCell>
        <GridCell rowKey={rowKey} column="lk" label={row.name} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
          {row.lk}
        </GridCell>
        <GridCell rowKey={rowKey} column="zgp" label={row.name} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
          {row.zgp}
        </GridCell>
        <GridCell rowKey={rowKey} column="nal" label={row.name} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
          {row.nal}
        </GridCell>
      </tr>
      {row.sources.map((source) => {
        const key = `s-${source.razpadId}`;
        const label = `поръчка ${source.orderNo}`;
        return (
          <Fragment key={source.razpadId}>
            <tr className={`${rowClass(marks, key)} source`.trim()}>
              <GridCell rowKey={key} column="razpad" label={label} marks={marks} className="razpad" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {String(source.razpadId)}
              </GridCell>
              <GridCell rowKey={key} column="detail" label={label} marks={marks} className="source-order" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.orderNo}
              </GridCell>
              <GridCell rowKey={key} column="client" label={label} marks={marks} onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.client}
              </GridCell>
              <GridCell rowKey={key} column="product" label={label} marks={marks} onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.product}
              </GridCell>
              <GridCell rowKey={key} column="due" label={label} marks={marks} className="due" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {formatDue(source.due)}
              </GridCell>
              <GridCell rowKey={key} column="plan" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.plan}
              </GridCell>
              <GridCell rowKey={key} column="lk" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.lk}
              </GridCell>
              <GridCell rowKey={key} column="zgp" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.zgp}
              </GridCell>
              <GridCell rowKey={key} column="nal" label={label} marks={marks} className="num" onMarkCell={onMarkCell} onCellMenu={onCellMenu}>
                {source.nal}
              </GridCell>
            </tr>
            {breakdown || loadingBreakdown ? (
              <BreakdownRow
                columns={9}
                breakdown={breakdown?.rows[String(source.razpadId)]}
                loading={loadingBreakdown}
              />
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}

function GridCell({
  rowKey,
  column,
  label,
  marks,
  className,
  colSpan,
  onMarkCell,
  onCellMenu,
  children,
}: {
  rowKey: string;
  column: GridColumn;
  label: string;
  marks: MarkState;
  className?: string;
  colSpan?: number;
  onMarkCell: (event: MouseEvent, rowKey: string, column: GridColumn) => void;
  onCellMenu: (event: MouseEvent, rowKey: string, column: GridColumn, label: string) => void;
  children: string;
}) {
  const marked = marks.kind === "cell" && marks.keys.includes(cellKey(rowKey, column));
  return (
    <td
      className={[className, marked ? "marked" : ""].filter(Boolean).join(" ") || undefined}
      colSpan={colSpan}
      data-row={rowKey}
      data-col={column}
      onClick={(event) => onMarkCell(event, rowKey, column)}
      onContextMenu={(event) => onCellMenu(event, rowKey, column, label)}
    >
      {children}
    </td>
  );
}

function rowClass(marks: MarkState, key: string): string | undefined {
  return marks.kind === "row" && marks.keys.includes(key) ? "selected" : undefined;
}

function BreakdownRow({
  columns,
  breakdown,
  loading,
}: {
  columns: number;
  breakdown: LkBreakdown | undefined;
  loading: boolean;
}) {
  return (
    <tr className="breakdown" onContextMenu={(event) => event.preventDefault()}>
      <td className="breakdown" colSpan={columns}>
        {loading && !breakdown ? <p>Зареждане на сметката…</p> : null}
        {breakdown ? <BreakdownBody breakdown={breakdown} /> : null}
        {!loading && !breakdown ? <p>Няма сметка за този ред.</p> : null}
      </td>
    </tr>
  );
}

function BreakdownBody({ breakdown }: { breakdown: LkBreakdown }) {
  return (
    <div>
      <p>
        План {qty(breakdown.plan)} · вече генерирано LK {qty(breakdown.generated)} · остатък {qty(breakdown.remainder)}
      </p>
      {breakdown.components.length === 0 ? <p>Няма компоненти.</p> : null}
      {breakdown.components.map((component) => (
        <p key={component.id}>
          Компонент {component.idgnm ?? "без idgnm"} · pril {qty(component.pril)} · f_nal {qty(component.nal)} · цели бройки{" "}
          {component.skipped ? "не участва" : qty(component.units)}
        </p>
      ))}
    </div>
  );
}

function qty(value: number | null): string {
  return value == null ? "" : formatPlan(value);
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || "Заявката не мина.");
  return body;
}

function message(reason: unknown): string {
  if (reason instanceof Error && reason.message) return reason.message;
  return "Няма връзка със сървъра.";
}
