import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { errorMessage } from "../api/client";
import { useAuth } from "../components/auth";

export default function LoginPage({ next }: { next: string }) {
  const { login } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(name.trim(), pw);
      nav(next || "/", { replace: true });
    } catch (ex) {
      setErr(errorMessage(ex));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login-card col gap-lg" onSubmit={submit}>
        <div>
          <h1><img src="/favicon.svg" width={26} height={26} alt="" />OpenDriveAnnotate</h1>
          <div className="muted small">Collaborative annotation of two-camera driving video</div>
        </div>
        <label className="field"><span>Name</span>
          <input autoFocus autoComplete="username" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field"><span>Password</span>
          <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {err && <div className="notice bad small">{err}</div>}
        <button className="primary" disabled={busy || !name || !pw} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
        <div className="faint tiny">
          Footage shows identifiable people. Use only on approved machines and never share frames outside the study team.
        </div>
      </form>
    </div>
  );
}
