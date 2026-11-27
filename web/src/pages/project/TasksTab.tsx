import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../../api/client";
import type { Project, Task, TaskStatus } from "../../api/types";
import { useAuth } from "../../components/auth";
import { ErrorBox, Loading, StatusBadge, useAsync, useToast } from "../../components/ui";
import { fmtDuration } from "../../lib/format";

const STATUSES: TaskStatus[] = ["todo", "in_progress", "submitted", "accepted", "rejected"];

export function TasksTab({ project }: { project: Project }) {
  const { user, isAdmin, isReviewer } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [status, setStatus] = useState<string>("");
  const [assignee, setAssignee] = useState<string>(isReviewer ? "" : user?.name ?? "");
  const [mine, setMine] = useState(!isReviewer);
  const tasks = useAsync(() => api.tasks(project.id, { status, assignee: mine ? undefined : assignee, mine }),
    [project.id, status, assignee, mine]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkAssignee, setBulkAssignee] = useState("");

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    (tasks.data ?? []).forEach((t) => (c[t.status] = (c[t.status] ?? 0) + 1));
    return c;
  }, [tasks.data]);

  async function startNext() {
    try {
      const r = await api.nextTask(project.id);
      if (r.task_id) nav(`/tasks/${r.task_id}`);
      else toast.show("Nothing left in your queue for this project 🎉", "success");
    } catch (e) {
      toast.error(e);
    }
  }

  async function reassign() {
    if (!bulkAssignee) return;
    try {
      await Promise.all([...sel].map((id) => api.patchTask(id, { assignee: bulkAssignee })));
      toast.show(`Reassigned ${sel.size} task(s) to ${bulkAssignee}`, "success");
      setSel(new Set());
      tasks.reload();
    } catch (e) {
      toast.error(e);
    }
  }

  const list: Task[] = tasks.data ?? [];
  return (
    <div className="col gap-lg">
      <div className="row wrap">
        <button className="primary" onClick={() => void startNext()}>▶ Start next task</button>
        <span className="spacer" />
        {isReviewer && (
          <label className="check small"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />Only mine</label>
        )}
        {isReviewer && !mine && (
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">All assignees</option>
            {project.members.map((m) => <option key={m.id} value={m.name}>{m.display_name}</option>)}
          </select>
        )}
        <div className="btn-group">
          <button className={status === "" ? "active" : ""} onClick={() => setStatus("")}>All</button>
          {STATUSES.map((s) => (
            <button key={s} className={status === s ? "active" : ""} onClick={() => setStatus(s)}>
              {s.replace("_", " ")}{status === "" && counts[s] ? ` · ${counts[s]}` : ""}
            </button>
          ))}
        </div>
      </div>
      {isAdmin && sel.size > 0 && (
        <div className="notice info row">
          <span className="grow">{sel.size} selected</span>
          <select value={bulkAssignee} onChange={(e) => setBulkAssignee(e.target.value)}>
            <option value="">Reassign to…</option>
            {project.members.map((m) => <option key={m.id} value={m.name}>{m.display_name}</option>)}
          </select>
          <button className="sm" disabled={!bulkAssignee} onClick={() => void reassign()}>Apply</button>
          <button className="sm ghost" onClick={() => setSel(new Set())}>Clear</button>
        </div>
      )}
      {tasks.error ? <ErrorBox error={tasks.error} retry={tasks.reload} /> : null}
      <div className="card flush">
        {tasks.loading && !tasks.data ? <Loading /> : list.length === 0 ? (
          <div className="empty">
            No tasks {status ? `with status “${status.replace("_", " ")}”` : "here yet"}.
            {isReviewer && " Use the Recordings tab to create tasks."}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                {isAdmin && <th style={{ width: 28 }}><input type="checkbox" checked={sel.size === list.length}
                  onChange={(e) => setSel(e.target.checked ? new Set(list.map((t) => t.id)) : new Set())} /></th>}
                <th>Recording</th><th>Date</th><th>Assignee</th><th>Status</th><th className="num">Labels</th>
                <th className="num">Time spent</th><th>Overlap</th><th className="num">Priority</th><th />
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id} className={`clickable ${sel.has(t.id) ? "selected" : ""}`} onClick={() => nav(`/tasks/${t.id}`)}>
                  {isAdmin && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(t.id)} onChange={(e) => {
                    const s = new Set(sel);
                    if (e.target.checked) s.add(t.id); else s.delete(t.id);
                    setSel(s);
                  }} /></td>}
                  <td><b>{t.alias}</b> {t.participant_ref && t.participant_ref !== t.alias && <span className="faint small">{t.participant_ref}</span>}</td>
                  <td className="mono small">{t.local_date ?? "–"}</td>
                  <td>{t.assignee ?? <span className="faint">unassigned</span>}</td>
                  <td><StatusBadge status={t.status} /></td>
                  <td className="num">{t.annotation_count ?? 0}</td>
                  <td className="num">{fmtDuration(t.time_spent_s)}</td>
                  <td>{t.overlap_of ? <span className="badge" title="Second annotator for agreement">2nd</span> : ""}</td>
                  <td className="num">{t.priority}</td>
                  <td className="right"><button className="sm" onClick={(e) => { e.stopPropagation(); nav(`/tasks/${t.id}`); }}>
                    {t.status === "submitted" && isReviewer ? "Review" : "Open"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
