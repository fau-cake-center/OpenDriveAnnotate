import { useCallback, useEffect, useState } from "react";

import { api } from "../../api/client";
import type { Project, Recording } from "../../api/types";
import { useAuth } from "../../components/auth";
import { ErrorBox, Loading, useToast } from "../../components/ui";
import { fmtDateTime, fmtDuration, fmtNum, humanStatus } from "../../lib/format";

interface Filters { case: string; kind: string; local_date: string; participant: string; obd_status: string }

function StatusCell({ s }: { s: string }) {
  const cls = s === "summary_only" || s === "present" ? "ok" : s === "no_telemetry" || s === "not_found" ? "" : "warn";
  return <span className={`badge ${cls}`}>{humanStatus(s)}</span>;
}

export function RecordingsTab({ project, onCreated }: { project: Project; onCreated: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [f, setF] = useState<Filters>({ case: "", kind: "", local_date: "", participant: "", obd_status: "" });
  const [items, setItems] = useState<Recording[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [assignees, setAssignees] = useState<string[]>([]);
  const [overlap, setOverlap] = useState(0.2);
  const [priority, setPriority] = useState(0);
  const [hideTasked, setHideTasked] = useState(true);

  const load = useCallback(async (reset: boolean, cur: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.dbRecordings({ project_id: project.id, limit: 100, cursor: reset ? null : cur, ...f });
      setItems((xs) => (reset ? page.items : [...xs, ...page.items]));
      setCursor(page.next_cursor);
      setTotal(page.total);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [project.id, f]);

  useEffect(() => { setSel(new Set()); void load(true, null); }, [load]);

  const visible = items.filter((r) => !hideTasked || !r.tasks_in_project);

  async function create() {
    try {
      const r = await api.createTasks(project.id, { recording_ids: [...sel], assignees, overlap_fraction: overlap, priority });
      toast.show(`Created ${r.created} task(s)${r.skipped_existing.length ? `, skipped ${r.skipped_existing.length} already in project` : ""}`, "success");
      setSel(new Set());
      onCreated();
      void load(true, null);
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="col gap-lg">
      <div className="row wrap">
        <select value={f.case} onChange={(e) => setF({ ...f, case: e.target.value })} title="Telemetry case">
          <option value="">Any case</option>
          <option value="A">A · GPS + OBD</option><option value="B">B · GPS only</option>
          <option value="C">C · OBD only</option><option value="D">D · video only</option>
        </select>
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          <option value="">Trips and video sessions</option><option value="trip">Trips</option><option value="video_session">Video-only sessions</option>
        </select>
        <select value={f.obd_status} onChange={(e) => setF({ ...f, obd_status: e.target.value })}>
          <option value="">Any OBD</option><option value="summary_only">OBD summary</option><option value="not_found">No OBD</option>
        </select>
        <input type="date" value={f.local_date} onChange={(e) => setF({ ...f, local_date: e.target.value })} title="Local date" />
        {isAdmin && <input placeholder="Participant" value={f.participant} onChange={(e) => setF({ ...f, participant: e.target.value })} style={{ width: 120 }} />}
        <label className="check small"><input type="checkbox" checked={hideTasked} onChange={(e) => setHideTasked(e.target.checked)} />Hide recordings already in this project</label>
        <span className="spacer" />
        <span className="muted small">{total} recordings in OpenDriveDB match</span>
      </div>

      {sel.size > 0 && (
        <div className="card col">
          <div className="row"><h3 className="grow">Create {sel.size} task{sel.size > 1 ? "s" : ""}</h3></div>
          <div className="row wrap gap-lg" style={{ alignItems: "flex-end" }}>
            <div className="col grow">
              <span className="small muted">Assignees (round-robin)</span>
              <div className="chips">
                {project.members.map((m) => (
                  <label key={m.id} className={`chip ${assignees.includes(m.name) ? "on" : ""}`}>
                    <input type="checkbox" checked={assignees.includes(m.name)} onChange={(e) =>
                      setAssignees(e.target.checked ? [...assignees, m.name] : assignees.filter((x) => x !== m.name))} />
                    {m.display_name}
                  </label>
                ))}
              </div>
            </div>
            <label className="field" style={{ width: 220 }}>
              <span>Overlap for agreement: {Math.round(overlap * 100)}%</span>
              <input type="range" min={0} max={1} step={0.05} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))}
                disabled={assignees.length < 2} />
            </label>
            <label className="field" style={{ width: 90 }}><span>Priority</span>
              <input type="number" value={priority} onChange={(e) => setPriority(Number(e.target.value))} />
            </label>
            {isAdmin
              ? <button className="primary" onClick={() => void create()}>Create tasks</button>
              : <span className="muted small">Only admins can create tasks.</span>}
          </div>
          {assignees.length < 2 && <div className="faint tiny">Pick at least two assignees to give a share of recordings to a second annotator.</div>}
        </div>
      )}

      {error ? <ErrorBox error={error} retry={() => void load(true, null)} /> : null}
      <div className="card flush" style={{ maxHeight: 620, overflow: "auto" }}>
        <table className="table compact">
          <thead>
            <tr>
              <th style={{ width: 28 }}><input type="checkbox" checked={visible.length > 0 && visible.every((r) => sel.has(r.id))}
                onChange={(e) => setSel(e.target.checked ? new Set(visible.map((r) => r.id)) : new Set())} /></th>
              <th>Start</th><th>Kind</th><th>Case</th>{isAdmin && <th>Participant</th>}
              <th className="num">Clips</th><th className="num">Video</th><th className="num">Duration</th><th className="num">Distance</th>
              <th>GPS</th><th>OBD</th><th>IMU</th><th className="num">Tasks</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id} className={`clickable ${sel.has(r.id) ? "selected" : ""}`} onClick={() => {
                const s = new Set(sel);
                if (s.has(r.id)) s.delete(r.id); else s.add(r.id);
                setSel(s);
              }}>
                <td><input type="checkbox" readOnly checked={sel.has(r.id)} /></td>
                <td className="small nowrap">{fmtDateTime(r.started_at)}</td>
                <td>{r.kind === "trip" ? "trip" : <span className="faint">video only</span>}</td>
                <td><span className="badge">{r.case_code}</span></td>
                {isAdmin && <td className="small">{r.participant_ref}</td>}
                <td className="num">{r.clip_count}</td>
                <td className="num">{fmtDuration(r.video_s)}</td>
                <td className="num">{fmtDuration(r.duration_s)}</td>
                <td className="num">{r.distance_mi === null ? "–" : `${fmtNum(r.distance_mi)} mi`}</td>
                <td><StatusCell s={r.gps_status} /></td>
                <td><StatusCell s={r.obd_status} /></td>
                <td><StatusCell s={r.imu_status} /></td>
                <td className="num">{r.tasks_in_project ? <span className="badge ok">{r.tasks_in_project}</span> : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && <Loading />}
        {!loading && visible.length === 0 && <div className="empty">No recordings match these filters.</div>}
      </div>
      {cursor && <div className="row"><button onClick={() => void load(false, cursor)} disabled={loading}>Load more</button>
        <span className="muted small">{items.length} of {total} loaded</span></div>}
    </div>
  );
}
