import { useEffect, useState, type FormEvent } from "react";
import type { Operator } from "../lk-create";

async function readJson<T>(response: Response): Promise<T> {
  let body: T & { error?: string };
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

export async function loadSession(): Promise<Operator | null> {
  const body = await readJson<{ operator: Operator | null }>(await fetch("/api/auth/session"));
  return body.operator ?? null;
}

export function OperatorLogin({
  operator,
  onChange,
}: {
  operator: Operator | null;
  onChange: (operator: Operator | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setError("");
    try {
      await readJson(await fetch("/api/auth/logout", { method: "POST" }));
      onChange(null);
    } catch (reason: unknown) {
      setError(message(reason));
    }
  }

  return (
    <div className="operator-bar">
      {error ? <span className="error">{error}</span> : null}
      {operator ? (
        <>
          <span className="operator-name">Оператор: {operator.ime || operator.id}</span>
          <button type="button" className="secondary" onClick={() => void logout()}>Изход</button>
        </>
      ) : (
        <button type="button" className="recalc" onClick={() => setOpen(true)}>Вход</button>
      )}
      {open ? (
        <LoginDialog
          onClose={() => setOpen(false)}
          onLogin={(next) => {
            setOpen(false);
            onChange(next);
          }}
        />
      ) : null}
    </div>
  );
}

function LoginDialog({ onClose, onLogin }: { onClose: () => void; onLogin: (operator: Operator) => void }) {
  const [operators, setOperators] = useState<Operator[] | null>(null);
  const [operatorId, setOperatorId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancel = false;
    fetch("/api/auth/operators")
      .then(readJson<Operator[]>)
      .then((rows) => {
        if (!cancel) setOperators(rows);
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(message(reason));
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!operatorId) return setError("Изберете оператор.");
    if (!password.trim()) return setError("Въведете парола.");
    setBusy(true);
    setError("");
    try {
      const body = await readJson<{ operator: Operator }>(
        await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operatorId: Number(operatorId), password }),
        }),
      );
      setPassword("");
      onLogin(body.operator);
    } catch (reason: unknown) {
      setPassword("");
      setError(message(reason));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal lk-modal login-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="login-title">Вход на оператор</h2>
        <form className="lk-form" onSubmit={(event) => void submit(event)} noValidate>
          <label>
            Оператор
            <select value={operatorId} onChange={(event) => setOperatorId(event.target.value)} disabled={!operators} autoFocus>
              <option value="">{operators ? "Изберете оператор" : "Зареждане…"}</option>
              {(operators ?? []).map((item) => (
                <option key={item.id} value={item.id}>{item.ime || item.id}</option>
              ))}
            </select>
          </label>
          <label>
            Парола
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error ? <p className="error" role="alert">{error}</p> : null}
          <div className="lk-actions">
            <button type="button" className="secondary" onClick={onClose}>Отказ</button>
            <button type="submit" className="recalc" disabled={busy || !operators}>{busy ? "Влизане…" : "Влез"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
