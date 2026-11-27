import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { api } from "../api/client";
import type { Project, TaskStatus, User } from "../api/types";
import { useAuth } from "../components/auth";
import { Shell } from "../components/Shell";
import { Avatar, ErrorBox, Loading, Modal, useAsync, useToast } from "../components/ui";

const ORDER: TaskStatus[] = ["todo", "in_progress", "submitted", "accepted", "rejected"];
const COLORS: Record<TaskStatus, string> = {
  todo: "var(--line-strong)", in_progress: "var(--accent)", submitted: "var(--violet)", accepted: "var(--ok)",
  rejected: "var(--bad)",
};

export function StatusBar({ counts }: { counts: Partial<Record<TaskStatus, number>> }) {
  const total = ORDER.reduce((a, s) => a + (counts[s] ?? 0), 0);
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="bar">
        {total > 0 && ORDER.map((s) => (counts[s] ? <span key={s} style={{ width: `${(100 * (counts[s] ?? 0)) / total}%`, background: COLORS[s] }} /> : null))}
      </div>
      <div className="row wrap tiny muted">
        {ORDER.map((s) => (
          <span key={s} className="row" style={{ gap: 4 }}>
            <span className="swatch" style={{ background: COLORS[s] }} />{s.replace("_", " ")} {counts[s] ?? 0}
          </span>
        ))}
      </div>
    </div>
  );
}

export function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const toast = useToast();
  const users = useAsync(() => api.users(), []);
  const [f, setF] = useState({ name: "", description: "", guidelines: "", blind: true, tol: 1 });
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const p = await api.createProject({
        name: f.name.trim(), description: f.description, guidelines: f.guidelines, blind: f.blind,
        event_tolerance_s: f.tol, member_ids: [...members],
      });
      toast.show(`Project “${p.name}” created with the default label schema`, "success");
      onCreated(p);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="New project" onClose={onClose} wide footer={<>
      <button onClick={onClose}>Cancel</button>
      <button className="primary" disabled={!f.name.trim() || busy} onClick={() => void create()}>Create project</button>
    </>}>
      <label className="field"><span>Name</span><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="field"><span>Description</span><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label className="field"><span>Labeling guidelines (shown in the workspace)</span>
        <textarea rows={6} value={f.guidelines} placeholder="Definitions, edge cases, when to use “unsure”…"
          onChange={(e) => setF({ ...f, guidelines: e.target.value })} />
      </label>
      <div className="row gap-lg">
        <label className="check"><input type="checkbox" checked={f.blind} onChange={(e) => setF({ ...f, blind: e.target.checked })} />
          Blind mode (hide participant and device IDs from non-admins)</label>
        <label className="field" style={{ width: 200 }}><span>Event match tolerance (s)</span>
          <input type="number" step={0.1} min={0.1} value={f.tol} onChange={(e) => setF({ ...f, tol: Number(e.target.value) })} />
        </label>
      </div>
      <div className="notice info small">The project starts from the default label schema for this collection (road/driver events,
        environment and cabin segments, clip quality flags). You can edit it as a new version later.</div>
      <div>
        <h4 style={{ marginBottom: 6 }}>Members</h4>
        {users.loading && <Loading />}
        <div className="chips">
          {(users.data ?? []).filter((u) => u.active).map((u: User) => (
            <label key={u.id} className={`chip ${members.has(u.id) ? "on" : ""}`}>
              <input type="checkbox" checked={members.has(u.id)} onChange={(e) => {
                const s = new Set(members);
                if (e.target.checked) s.add(u.id); else s.delete(u.id);
                setMembers(s);
              }} />
              {u.display_name} <span className="faint tiny">{u.role}</span>
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export default function ProjectsPage() {
  const { isAdmin, user } = useAuth();
  const nav = useNavigate();
  const projects = useAsync(() => api.projects(), []);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const list = (projects.data ?? []).filter((p) => showArchived || !p.archived);

  return (
    <Shell crumbs={<span>Projects</span>}>
      <div className="row" style={{ marginBottom: 14 }}>
        <div className="grow">
          <h1>Projects</h1>
          <div className="muted">Welcome back, {user?.display_name}. Pick a project to continue annotating.</div>
        </div>
        <label className="check small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label>
        {isAdmin && <button className="primary" onClick={() => setCreating(true)}>+ New project</button>}
      </div>
      {projects.error ? <ErrorBox error={projects.error} retry={projects.reload} /> : null}
      {projects.loading && !projects.data && <Loading />}
      {projects.data && list.length === 0 && (
        <div className="card empty">
          {isAdmin ? "No projects yet. Create one to start assigning recordings." : "You are not a member of any project yet. Ask an admin to add you."}
        </div>
      )}
      <div className="grid-cards">
        {list.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`} className="card col" style={{ color: "inherit", textDecoration: "none" }}>
            <div className="row">
              <h2 className="grow ellipsis">{p.name}</h2>
              {p.blind && <span className="badge" title="Participant IDs hidden from annotators">blind</span>}
              {p.archived && <span className="badge warn">archived</span>}
              <span className="badge">schema v{p.schema_version ?? "–"}</span>
            </div>
            <div className="muted small ellipsis">{p.description || "No description"}</div>
            <StatusBar counts={p.task_counts} />
            <div className="row">
              <span className="avatars">{p.members.slice(0, 8).map((m) => <Avatar key={m.id} name={m.display_name} color={m.color} />)}</span>
              <span className="faint tiny">{p.members.length} members</span>
            </div>
          </Link>
        ))}
      </div>
      {creating && <NewProjectModal onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); nav(`/projects/${p.id}`); }} />}
    </Shell>
  );
}
