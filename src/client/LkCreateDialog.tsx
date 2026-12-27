import { useEffect, useRef, useState, type FormEvent } from "react";
import { initialOperator, isZeroKol, parseLkCreate, type LkCreated, type LkCreateInput, type LkDefaults, type Operator, type Warehouse } from "../lk-create";
import { formatPlan } from "../schedule";

function warehouseLabel(item: Warehouse): string {
  return [item.kod, item.ime].filter(Boolean).join(" ");
}

const OPERATOR_KEY = "inexerpai.lk.operatorId";

function rememberedOperator(): string | null {
  try {
    return window.localStorage.getItem(OPERATOR_KEY);
  } catch {
    return null;
  }
}

function rememberOperator(id: string): void {
  if (!id) return;
  try {
    window.localStorage.setItem(OPERATOR_KEY, id);
  } catch {
    // Без достъп до паметта на браузъра изборът важи само за този диалог.
  }
}

function newRequestId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readJson<T>(response: Response): Promise<T> {
  let body: (T & { error?: string }) | null = null;
  try {
    body = (await response.json()) as T & { error?: string };
  } catch {
    throw new Error("Сървърът не върна валиден отговор.");
  }
  if (!response.ok) throw new Error(body.error || "Заявката не мина.");
  return body;
}

function message(reason: unknown): string {
  return reason instanceof Error && reason.message ? reason.message : "Няма връзка със сървъра.";
}

export function LkCreateDialog({
  razpadId,
  sessionOperator = null,
  onClose,
  onCreated,
}: {
  razpadId: number;
  sessionOperator?: Operator | null;
  onClose: () => void;
  onCreated: (created: LkCreated) => void;
}) {
  const [defaults, setDefaults] = useState<LkDefaults | null>(null);
  const [kol, setKol] = useState("");
  const [mat, setMat] = useState("");
  const [ceh, setCeh] = useState("");
  const [operator, setOperator] = useState("");
  const [pending, setPending] = useState<LkCreateInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const requestId = useRef(newRequestId());

  useEffect(() => {
    let cancel = false;
    fetch(`/api/lk/defaults?razpadId=${razpadId}`)
      .then(readJson<LkDefaults>)
      .then((next) => {
        if (cancel) return;
        setDefaults(next);
        setKol(next.kol == null ? "" : String(next.kol));
        setMat(next.warehouseMatId == null ? "" : String(next.warehouseMatId));
        setCeh(next.warehouseCehId == null ? "" : String(next.warehouseCehId));
        const chosen = initialOperator(rememberedOperator(), next.operators, next.operatorId);
        setOperator(chosen == null ? "" : String(chosen));
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(message(reason));
      });
    return () => {
      cancel = true;
    };
  }, [razpadId]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !inFlight.current) onClose();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  function review(event: FormEvent) {
    event.preventDefault();
    if (isZeroKol(kol)) return;
    try {
      const input = parseLkCreate(
        { razpadId, kol, warehouseMatId: mat, warehouseCehId: ceh, operatorId: operator, confirm: true, requestId: requestId.current },
        null,
        sessionOperator?.id ?? null,
      );
      if (!sessionOperator) rememberOperator(String(input.operatorId));
      setError("");
      setPending(input);
    } catch (reason: unknown) {
      setError(message(reason));
    }
  }

  async function confirm() {
    if (!pending || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const created = await readJson<LkCreated>(
        await fetch("/api/lk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...pending, confirm: true }),
        }),
      );
      onCreated(created);
    } catch (reason: unknown) {
      setError(message(reason));
      inFlight.current = false;
      setSaving(false);
    }
  }

  const close = () => {
    if (!inFlight.current) onClose();
  };
  const warehouseName = (id: number) => {
    const item = defaults?.warehouses.find((entry) => entry.id === id);
    return item ? warehouseLabel(item) : String(id);
  };
  const operatorName = (id: number) => (sessionOperator?.id === id ? sessionOperator.ime : "") || defaults?.operators.find((entry) => entry.id === id)?.ime || String(id);
  const maxText = defaults?.maxKol == null ? "няма данни" : formatPlan(defaults.maxKol);

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="modal lk-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lk-create-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="lk-create-title">Създаване на LK</h2>
        <p className="muted">
          razpad.id {razpadId}
          {defaults?.orderNo ? ` · поръчка ${defaults.orderNo}` : ""}
        </p>
        {!defaults && !error ? <p className="muted">Зареждане…</p> : null}
        {defaults?.stockWarning ? (
          <p className="lk-warning" role="alert">
            {defaults.maxKol == null ? "Внимание! +LK за този ред не може да се изчисли." : "Внимание! В момента не е възможно LK (+LK = " + maxText + ")."}
          </p>
        ) : null}
        {defaults?.noLinesWarning ? (
          <p className="lk-warning lk-no-lines" role="alert">
            Внимание! Няма подходящи компоненти. LK ще бъде създадена без редове. Можете да продължите.
          </p>
        ) : null}
        {defaults && !pending ? (
          <form className="lk-form" onSubmit={review} noValidate>
            <label>
              Количество
              <input inputMode="numeric" value={kol} onChange={(event) => setKol(event.target.value)} required autoFocus />
            </label>
            {defaults.kol == null ? (
              <p className="lk-hint lk-needs-recalc">Няма изчислено +LK за този ред. Първо натиснете Преизчисли.</p>
            ) : null}
            {isZeroKol(kol) ? (
              <p className="lk-hint lk-zero-kol" role="status">Количеството е 0. С него не може да се създаде LK.</p>
            ) : null}
            <label>
              Max количество
              <input value={maxText} readOnly />
            </label>
            <label>
              Склад Материали
              <select value={mat} onChange={(event) => setMat(event.target.value)} required>
                <option value="">Изберете склад</option>
                {defaults.warehouses.map((item) => (
                  <option key={item.id} value={item.id}>{warehouseLabel(item)}</option>
                ))}
              </select>
            </label>
            <label>
              Цех
              <select value={ceh} onChange={(event) => setCeh(event.target.value)} required>
                <option value="">Изберете цех</option>
                {defaults.warehouses.map((item) => (
                  <option key={item.id} value={item.id}>{warehouseLabel(item)}</option>
                ))}
              </select>
            </label>
            {sessionOperator ? (
              <label>
                Оператор
                <input value={sessionOperator.ime || String(sessionOperator.id)} readOnly />
              </label>
            ) : (
            <label>
              Оператор
              <select value={operator} onChange={(event) => { setOperator(event.target.value); rememberOperator(event.target.value); }} required>
                <option value="">Изберете оператор</option>
                {defaults.operators.map((item) => (
                  <option key={item.id} value={item.id}>{item.ime || item.id}</option>
                ))}
              </select>
            </label>
            )}
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="lk-actions">
              <button type="button" className="secondary" onClick={close}>Отказ</button>
              <button type="submit" className="recalc" disabled={isZeroKol(kol)}>Продължи</button>
            </div>
          </form>
        ) : null}
        {defaults && pending ? (
          <div className="lk-confirm">
            <p><strong>Да се запише ли нова LK в ERP?</strong></p>
            <p>Количество: {pending.kol}</p>
            <p>Склад Материали: {warehouseName(pending.warehouseMatId)}</p>
            <p>Цех: {warehouseName(pending.warehouseCehId)}</p>
            <p>Оператор: {operatorName(pending.operatorId)}</p>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="lk-actions">
              <button type="button" className="secondary" disabled={saving} onClick={() => { setPending(null); setError(""); }}>
                Назад
              </button>
              <button type="button" className="recalc" disabled={saving} onClick={() => void confirm()}>
                {saving ? "Записване…" : "Потвърди и запиши"}
              </button>
            </div>
          </div>
        ) : null}
        {!defaults ? (
          <>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <button type="button" className="recalc" onClick={close}>Затвори</button>
          </>
        ) : null}
      </div>
    </div>
  );
}
