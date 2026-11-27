import { Fragment, useState } from "react";

import { api } from "../api/client";
import type { Project } from "../api/types";
import { useAuth } from "../components/auth";
import { ErrorBox, Loading, useAsync, useToast } from "../components/ui";
import { fmtNum, pct } from "../lib/format";

function score(x: number | null | undefined) {
  if (x === null || x === undefined) return <span className="faint">–</span>;
  const cls = x >= 0.8 ? "ok" : x >= 0.6 ? "warn" : "bad";
  return <span className={`badge ${cls}`}>{x.toFixed(2)}</span>;
}

export function StatsTab({ project }: { project: Project }) {
  const s = useAsync(() => api.stats(project.id), [project.id]);
  if (s.error) return <ErrorBox error={s.error} retry={s.reload} />;
  if (!s.data) return <Loading />;
  const d = s.data;
  const labels = Object.entries(d.by_label);
  const maxL = Math.max(1, ...labels.map(([, n]) => n));
  return (
    <div className="col gap-lg">
      <div className="tiles">
        <div className="tile"><div className="k">Tasks</div><div className="v">{d.tasks}</div></div>
        <div className="tile"><div className="k">Accepted</div><div className="v">{d.by_status.accepted ?? 0}</div></div>
        <div className="tile"><div className="k">Awaiting review</div><div className="v">{d.by_status.submitted ?? 0}</div></div>
        <div className="tile"><div className="k">Annotations</div><div className="v">{d.annotations}</div></div>
        <div className="tile"><div className="k">Marked unsure</div><div className="v">{pct(d.unsure_share)}</div></div>
        <div className="tile"><div className="k">Overlap pairs</div><div className="v">{d.overlap_pairs}</div></div>
      </div>
      <div className="row gap-lg" style={{ alignItems: "flex-start" }}>
        <div className="card flush grow">
          <div className="card-head"><h3>Per annotator</h3></div>
          <table className="table">
            <thead><tr><th>Annotator</th><th className="num">Tasks</th><th className="num">Submitted</th><th className="num">Accepted</th>
              <th className="num">Rejected</th><th className="num">Labels</th><th className="num">Hours</th><th className="num">Labels / h</th></tr></thead>
            <tbody>
              {Object.entries(d.per_annotator).map(([name, v]) => (
                <tr key={name}><td>{name}</td><td className="num">{v.tasks}</td><td className="num">{v.submitted}</td>
                  <td className="num">{v.accepted}</td><td className="num">{v.rejected}</td><td className="num">{v.annotations}</td>
                  <td className="num">{fmtNum(v.time_spent_h, 2)}</td>
                  <td className="num">{v.time_spent_h > 0 ? fmtNum(v.annotations / v.time_spent_h, 0) : "–"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card flush" style={{ width: 420 }}>
          <div className="card-head"><h3>Labels used</h3></div>
          <div className="panel-section col" style={{ gap: 5 }}>
            {labels.length === 0 && <span className="faint">No annotations yet.</span>}
            {labels.map(([k, n]) => (
              <div key={k} className="row small">
                <span style={{ width: 170 }} className="ellipsis">{k.split(":")[1]} <span className="faint tiny">{k.split(":")[0]}</span></span>
                <div className="bar grow"><span style={{ width: `${(100 * n) / maxL}%`, background: "var(--accent)" }} /></div>
                <span className="mono" style={{ width: 40, textAlign: "right" }}>{n}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AgreementTab({ project }: { project: Project }) {
  const [inProg, setInProg] = useState(false);
  const r = useAsync(() => api.agreement(project.id, inProg), [project.id, inProg]);
  const [open, setOpen] = useState<string | null>(null);
  if (r.error) return <ErrorBox error={r.error} retry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  return (
    <div className="col gap-lg">
      <div className="row">
        <div className="grow muted small">
          Recordings annotated by two people (overlap tasks). Events match one-to-one within ±{d.tolerance_s} s; segments use
          Cohen's κ over 1-second bins and temporal IoU. Annotations marked <i>unsure</i> are excluded and counted separately.
        </div>
        <label className="check small"><input type="checkbox" checked={inProg} onChange={(e) => setInProg(e.target.checked)} />Include in-progress tasks</label>
      </div>
      {d.pairs.length === 0 ? <div className="card empty">No overlapping task pairs are submitted yet. Give a share of recordings to a second
        annotator when creating tasks.</div> : (
        <>
          <div className="row gap-lg" style={{ alignItems: "flex-start" }}>
            <div className="card flush grow">
              <div className="card-head"><h3>Events · mean F1</h3></div>
              <table className="table compact"><thead><tr><th>Label</th><th className="num">Pairs</th><th className="num">F1</th></tr></thead>
                <tbody>{Object.entries(d.summary.event_f1).map(([k, v]) => (
                  <tr key={k}><td>{k}</td><td className="num">{v.n}</td><td className="num">{score(v.mean)}</td></tr>))}</tbody></table>
            </div>
            <div className="card flush grow">
              <div className="card-head"><h3>Segments · mean κ (1 s bins)</h3></div>
              <table className="table compact"><thead><tr><th>Label</th><th className="num">Pairs</th><th className="num">κ</th></tr></thead>
                <tbody>{Object.entries(d.summary.segment_kappa).map(([k, v]) => (
                  <tr key={k}><td>{k}</td><td className="num">{v.n}</td><td className="num">{score(v.mean)}</td></tr>))}</tbody></table>
            </div>
          </div>
          <div className="card flush">
            <div className="card-head"><h3>Pairs</h3></div>
            <table className="table">
              <thead><tr><th>Recording</th><th>Annotator A</th><th>Annotator B</th><th className="num">Event labels</th>
                <th className="num">Segment labels</th><th className="num">Unsure A/B</th><th /></tr></thead>
              <tbody>
                {d.pairs.map((p) => {
                  const key = `${p.alias}:${p.a}:${p.b}`;
                  return (
                    <Fragment key={key}>
                      <tr className="clickable" onClick={() => setOpen(open === key ? null : key)}>
                        <td><b>{p.alias}</b></td><td>{p.a}</td><td>{p.b}</td>
                        <td className="num">{Object.keys(p.result.events).length}</td>
                        <td className="num">{Object.keys(p.result.segments).length}</td>
                        <td className="num">{p.result.unsure.a} / {p.result.unsure.b}</td>
                        <td className="right">{open === key ? "▾" : "▸"}</td>
                      </tr>
                      {open === key && (
                        <tr><td colSpan={7} style={{ background: "var(--bg-2)" }}>
                          <div className="row gap-lg" style={{ alignItems: "flex-start" }}>
                            <table className="table compact grow"><thead><tr><th>Event</th><th className="num">A</th><th className="num">B</th>
                              <th className="num">Matched</th><th className="num">Only A</th><th className="num">Only B</th><th className="num">Mean Δt</th><th className="num">F1</th></tr></thead>
                              <tbody>{Object.entries(p.result.events).map(([k, v]) => (
                                <tr key={k}><td>{k}</td><td className="num">{v.a}</td><td className="num">{v.b}</td><td className="num">{v.matched}</td>
                                  <td className="num">{v.only_a}</td><td className="num">{v.only_b}</td>
                                  <td className="num">{v.mean_offset_s === null ? "–" : `${v.mean_offset_s}s`}</td><td className="num">{score(v.f1)}</td></tr>))}</tbody></table>
                            <table className="table compact grow"><thead><tr><th>Segment</th><th className="num">A (s)</th><th className="num">B (s)</th>
                              <th className="num">Overlap</th><th className="num">IoU</th><th className="num">κ</th></tr></thead>
                              <tbody>{Object.entries(p.result.segments).map(([k, v]) => (
                                <tr key={k}><td>{k}</td><td className="num">{v.a_s}</td><td className="num">{v.b_s}</td><td className="num">{v.overlap_s}</td>
                                  <td className="num">{score(v.iou)}</td><td className="num">{score(v.kappa_1s)}</td></tr>))}</tbody></table>
                          </div>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function ExportTab({ project }: { project: Project }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [acceptedOnly, setAcceptedOnly] = useState(true);
  const [withParticipant, setWithParticipant] = useState(false);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { blob, filename } = await api.exportZip(project.id, acceptedOnly, withParticipant);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast.show(`Downloaded ${filename}`, "success");
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card col gap-lg" style={{ maxWidth: 720 }}>
      <h3>Export annotations</h3>
      <div className="muted small">
        A ZIP with <code>annotations.jsonl</code> (one annotation per line), <code>manifest.json</code> (tool version, schema
        versions, recording IDs, time base) and <code>schemas.json</code>. Times are seconds on the OpenDriveDB recording
        timeline; <code>clip_id</code> + <code>clip_t_s</code> locate each label inside the source clip.
      </div>
      <label className="check"><input type="checkbox" checked={acceptedOnly} onChange={(e) => setAcceptedOnly(e.target.checked)} />
        Accepted tasks only (dataset release)</label>
      {isAdmin && (
        <label className="check"><input type="checkbox" checked={withParticipant} onChange={(e) => setWithParticipant(e.target.checked)} />
          Include participant references (restricted — internal analysis only)</label>
      )}
      <div><button className="primary" disabled={busy} onClick={() => void download()}>{busy ? "Preparing…" : "Download ZIP"}</button></div>
    </div>
  );
}
