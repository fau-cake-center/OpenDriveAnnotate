import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { errorMessage } from "../api/client";

// ---- toasts ------------------------------------------------------------------------------------
type ToastKind = "info" | "success" | "error" | "warn";
interface ToastItem { id: number; kind: ToastKind; text: string }
interface ToastApi {
  show(text: string, kind?: ToastKind, ms?: number): void;
  error(e: unknown, prefix?: string): void;
}

const ToastCtx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const show = useCallback((text: string, kind: ToastKind = "info", ms = 3500) => {
    const id = next.current++;
    setItems((xs) => [...xs.slice(-4), { id, kind, text }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), ms);
  }, []);
  const api = useMemo<ToastApi>(() => ({
    show,
    error: (e, prefix) => show(prefix ? `${prefix}: ${errorMessage(e)}` : errorMessage(e), "error", 6000),
  }), [show]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast(): ToastApi {
  const t = useContext(ToastCtx);
  if (!t) throw new Error("ToastProvider missing");
  return t;
}

// ---- modal -------------------------------------------------------------------------------------
export function Modal({ title, onClose, children, footer, wide }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true">
        <div className="modal-head"><h2 className="grow">{title}</h2><button className="ghost icon" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---- misc --------------------------------------------------------------------------------------
export function Spinner({ label }: { label?: string }) {
  return <span className="row"><span className="spinner" />{label && <span className="muted">{label}</span>}</span>;
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <div className="center-fill"><span className="spinner" />{label}</div>;
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="notice bad row">
      <span className="grow">{errorMessage(error)}</span>
      {retry && <button className="sm" onClick={retry}>Retry</button>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const label = ({ todo: "To do", in_progress: "In progress", submitted: "Submitted", accepted: "Accepted",
    rejected: "Rejected" } as Record<string, string>)[status] ?? status;
  return <span className={`badge ${status}`}>{label}</span>;
}

export function RoleBadge({ role }: { role: string }) {
  return <span className={`badge role-${role}`}>{role}</span>;
}

export function Avatar({ name, color, title }: { name: string; color: string; title?: string }) {
  const initials = name.split(/[\s._-]+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  return <span className="avatar" style={{ background: color }} title={title ?? name}>{initials || "?"}</span>;
}

/** Small async-data hook: { data, error, loading, reload, setData }. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const run = useCallback(() => {
    const my = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => { if (my === seq.current) setState({ data, error: null, loading: false }); },
      (error) => { if (my === seq.current) setState((s) => ({ data: s.data, error, loading: false })); },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  const setData = useCallback((d: T | ((prev: T | null) => T)) => {
    setState((s) => ({ ...s, data: typeof d === "function" ? (d as (p: T | null) => T)(s.data) : d }));
  }, []);
  return { ...state, reload: run, setData };
}
