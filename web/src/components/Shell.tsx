import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { DbStatus } from "../api/types";
import { useAuth, useTheme } from "./auth";
import { Avatar, RoleBadge } from "./ui";

function DbIndicator() {
  const [st, setSt] = useState<DbStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const poll = () => api.dbStatus().then((s) => alive && setSt(s), () => alive && setSt({ ok: false, url: "", error: "annotate server unreachable" }));
    poll();
    const h = setInterval(poll, 30_000);
    return () => { alive = false; clearInterval(h); };
  }, []);
  if (!st) return null;
  const media = st.health?.derived_media;
  const title = st.ok
    ? `OpenDriveDB ${st.health?.version ?? ""} at ${st.url}${media === false ? " — derived media disabled (no browser playback)" : ""}`
    : st.error ?? "OpenDriveDB unavailable";
  return (
    <span className="status-pill" title={title}>
      <span className={`dot ${st.ok ? (media === false ? "warn" : "ok") : "bad"}`} />
      OpenDriveDB {st.ok ? "connected" : "offline"}
    </span>
  );
}

export function TopBar({ crumbs, right }: { crumbs?: ReactNode; right?: ReactNode }) {
  const { user, logout } = useAuth();
  const [theme, toggle] = useTheme();
  return (
    <header className="topbar">
      <Link to="/" className="brand"><img src="/favicon.svg" alt="" />OpenDriveAnnotate</Link>
      {crumbs && <nav className="crumbs"><span className="sep">/</span>{crumbs}</nav>}
      <span className="spacer" />
      {right}
      <DbIndicator />
      <button className="ghost icon" onClick={toggle} title="Toggle light/dark theme">{theme === "dark" ? "☀" : "☾"}</button>
      {user && (
        <span className="row">
          <Avatar name={user.display_name} color={user.color} />
          <span className="small">{user.display_name}</span>
          <RoleBadge role={user.role} />
          <button className="ghost sm" onClick={() => void logout()}>Sign out</button>
        </span>
      )}
    </header>
  );
}

export function Shell({ crumbs, right, children }: { crumbs?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="app">
      <TopBar crumbs={crumbs} right={right} />
      <main className="page"><div className="page-narrow">{children}</div></main>
    </div>
  );
}
