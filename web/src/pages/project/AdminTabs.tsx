import { useState } from "react";

import { api } from "../../api/client";
import type { Project, Role } from "../../api/types";
import { useAuth } from "../../components/auth";
import { Avatar, ErrorBox, Loading, RoleBadge, useAsync, useToast } from "../../components/ui";

export function SettingsTab({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const toast = useToast();
  const users = useAsync(() => api.users(), []);
  const [f, setF] = useState({
    name: project.name, description: project.description, guidelines: project.guidelines, blind: project.blind,
    event_tolerance_s: project.event_tolerance_s, archived: project.archived,
  });
  const [members, setMembers] = useState<Set<string>>(new Set(project.members.map((m) => m.id)));

  async function save() {
    try {
      await api.patchProject(project.id, f);
      await api.setMembers(project.id, [...members]);
      toast.show("Project settings saved", "success");
      onSaved();
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="row gap-lg" style={{ alignItems: "flex-start" }}>
      <div className="card col grow">
        <h3>General</h3>
        <label className="field"><span>Name</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Description</span><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <label className="field"><span>Guidelines</span><textarea rows={12} value={f.guidelines} onChange={(e) => setF({ ...f, guidelines: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.blind} onChange={(e) => setF({ ...f, blind: e.target.checked })} />Blind mode</label>
        <label className="field" style={{ width: 220 }}><span>Event match tolerance (s)</span>
          <input type="number" step={0.1} min={0.1} value={f.event_tolerance_s} onChange={(e) => setF({ ...f, event_tolerance_s: Number(e.target.value) })} /></label>
        <label className="check"><input type="checkbox" checked={f.archived} onChange={(e) => setF({ ...f, archived: e.target.checked })} />Archived</label>
        <div><button className="primary" onClick={() => void save()}>Save settings</button></div>
      </div>
      <div className="card col" style={{ width: 360 }}>
        <h3>Members</h3>
        {users.loading && <Loading />}
        {(users.data ?? []).map((u) => (
          <label key={u.id} className="check">
            <input type="checkbox" checked={members.has(u.id)} onChange={(e) => {
              const s = new Set(members);
              if (e.target.checked) s.add(u.id); else s.delete(u.id);
              setMembers(s);
            }} />
            <Avatar name={u.display_name} color={u.color} /> {u.display_name} <RoleBadge role={u.role} />
            {!u.active && <span className="badge warn">disabled</span>}
          </label>
        ))}
        <div className="faint tiny">Members are saved together with the settings.</div>
      </div>
    </div>
  );
}

export function UsersTab() {
  const toast = useToast();
  const { user: me } = useAuth();
  const users = useAsync(() => api.users(), []);
  const [f, setF] = useState<{ name: string; display_name: string; password: string; role: Role }>({
    name: "", display_name: "", password: "", role: "annotator",
  });

  async function add() {
    try {
      await api.createUser({ ...f, display_name: f.display_name || undefined });
      toast.show(`Created ${f.name}`, "success");
      setF({ name: "", display_name: "", password: "", role: "annotator" });
      users.reload();
    } catch (e) {
      toast.error(e);
    }
  }

  async function patch(id: string, b: { role?: Role; active?: boolean }) {
    try {
      await api.patchUser(id, b);
      users.reload();
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="row gap-lg" style={{ alignItems: "flex-start" }}>
      <div className="card flush grow">
        {users.error ? <ErrorBox error={users.error} retry={users.reload} /> : null}
        <table className="table">
          <thead><tr><th>User</th><th>Login</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(users.data ?? []).map((u) => (
              <tr key={u.id}>
                <td className="row"><Avatar name={u.display_name} color={u.color} />{u.display_name}</td>
                <td className="mono small">{u.name}</td>
                <td>
                  <select value={u.role} disabled={u.id === me?.id} onChange={(e) => void patch(u.id, { role: e.target.value as Role })}>
                    <option value="annotator">annotator</option><option value="reviewer">reviewer</option><option value="admin">admin</option>
                  </select>
                </td>
                <td>{u.active ? <span className="badge ok">active</span> : <span className="badge warn">disabled</span>}</td>
                <td className="right">
                  {u.id !== me?.id && <button className="sm" onClick={() => void patch(u.id, { active: !u.active })}>{u.active ? "Disable" : "Enable"}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card col" style={{ width: 320 }}>
        <h3>Add team member</h3>
        <label className="field"><span>Login name</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Display name</span><input value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></label>
        <label className="field"><span>Initial password (min 8)</span><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <label className="field"><span>Role</span>
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="annotator">Annotator — labels assigned tasks</option>
            <option value="reviewer">Reviewer — reviews, agreement, export</option>
            <option value="admin">Admin — projects, tasks, users</option>
          </select></label>
        <button className="primary" disabled={f.name.length < 2 || f.password.length < 8} onClick={() => void add()}>Create user</button>
        <div className="faint tiny">Disabled users keep their labels; accounts are never deleted.</div>
      </div>
    </div>
  );
}
