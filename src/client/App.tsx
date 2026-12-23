import { Fragment, useEffect, useState } from "react";
import { formatDue, formatPlan, type DetailGroup, type DetailRow, type ProductRow } from "../schedule";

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

export function App() {
  const [workshops, setWorkshops] = useState<Workshop[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingView, setLoadingView] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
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
    setSelectedRow(null);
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

  const current = workshops.find((shop) => shop.id === selected);
  const busy = loadingList || loadingView || recalculating || loadingBreakdown;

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
              onClick={() => setSelected(shop.id)}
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
          </div>
        </nav>
        <main>
          {error ? <p className="error">{error}</p> : null}
          {current ? <h2>{current.name}</h2> : null}
          {loadingView ? <p className="muted">Зареждане…</p> : null}
          {view && !loadingView ? (
            <Schedule
              view={view}
              selectedRow={selectedRow}
              onSelectRow={setSelectedRow}
              breakdown={showBreakdown ? breakdown : null}
              loadingBreakdown={showBreakdown && loadingBreakdown}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}

function Schedule({
  view,
  selectedRow,
  onSelectRow,
  breakdown,
  loadingBreakdown,
}: {
  view: View;
  selectedRow: string | null;
  onSelectRow: (key: string) => void;
  breakdown: BreakdownView | null;
  loadingBreakdown: boolean;
}) {
  if (view.products.length === 0 && view.groups.length === 0) {
    return <p className="muted">Няма редове за това звено.</p>;
  }
  return (
    <>
      {view.products.length > 0 ? (
        <section>
          <h3>Изделия</h3>
          <table>
            <thead>
              <tr>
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
                return (
                  <Fragment key={row.izdId}>
                    <tr
                      className={selectedRow === key ? "selected" : undefined}
                      onClick={() => onSelectRow(key)}
                    >
                      <td>{row.orderNo}</td>
                      <td>{row.client}</td>
                      <td>{row.name}</td>
                      <td className="num">{row.plan}</td>
                      <td className="due">{formatDue(row.due)}</td>
                      <td className="num">{row.lk}</td>
                      <td className="num">{row.zgp}</td>
                      <td className="num">{row.nal}</td>
                    </tr>
                    {breakdown || loadingBreakdown ? (
                      <BreakdownRow
                        columns={8}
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
      {view.groups.map((group) => (
        <section key={group.name || "none"}>
          {group.name ? <h3>{group.name}</h3> : null}
          <table className="details">
            <colgroup>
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
              {group.rows.map((row) => {
                const key = `d-${row.idgnm}`;
                return (
                  <DetailRows
                    key={row.idgnm}
                    row={row}
                    selectedRow={selectedRow}
                    onSelectRow={onSelectRow}
                    rowKey={key}
                    breakdown={breakdown}
                    loadingBreakdown={loadingBreakdown}
                  />
                );
              })}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

function DetailRows({
  row,
  rowKey,
  selectedRow,
  onSelectRow,
  breakdown,
  loadingBreakdown,
}: {
  row: DetailRow;
  rowKey: string;
  selectedRow: string | null;
  onSelectRow: (key: string) => void;
  breakdown: BreakdownView | null;
  loadingBreakdown: boolean;
}) {
  return (
    <>
      <tr
        className={selectedRow === rowKey ? "selected" : "sum"}
        onClick={() => onSelectRow(rowKey)}
      >
        <td colSpan={3}>{row.name}</td>
        <td className="due">{formatDue(row.due)}</td>
        <td className="num">{row.plan}</td>
        <td className="num">{row.lk}</td>
        <td className="num">{row.zgp}</td>
        <td className="num">{row.nal}</td>
      </tr>
      {row.sources.map((source) => {
        const key = `s-${source.razpadId}`;
        return (
          <Fragment key={source.razpadId}>
            <tr
              className={selectedRow === key ? "selected source" : "source"}
              onClick={(event) => {
                event.stopPropagation();
                onSelectRow(key);
              }}
            >
              <td>{source.orderNo}</td>
              <td>{source.client}</td>
              <td>{source.product}</td>
              <td className="due">{formatDue(source.due)}</td>
              <td className="num">{source.plan}</td>
              <td className="num">{source.lk}</td>
              <td className="num">{source.zgp}</td>
              <td className="num">{source.nal}</td>
            </tr>
            {breakdown || loadingBreakdown ? (
              <BreakdownRow
                columns={8}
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
    <tr className="breakdown">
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
