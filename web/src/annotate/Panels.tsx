import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { Annotation, AnnCamera, AnnotationPatch, AttributeDef, LabelDef, SchemaDefinition, SubmitProblem } from "../api/types";
import { useToast } from "../components/ui";
import { fmtDateTime, fmtTime } from "../lib/format";
import { groupOf } from "./Timeline";

// ---- palette -------------------------------------------------------------------------------------
export function Palette({ schema, editable, openSegment, onEvent, onSegment, onFlag, currentFlags, inClip }: {
  schema: SchemaDefinition; editable: boolean; openSegment: string | null; inClip: boolean;
  currentFlags: Set<string>;
  onEvent(l: LabelDef): void; onSegment(l: LabelDef): void; onFlag(l: LabelDef): void;
}) {
  const item = (l: LabelDef, onClick: () => void, extra?: { open?: boolean; on?: boolean; disabled?: boolean }) => (
    <button key={l.key} className={`pal-item ${extra?.open ? "open" : ""}`} disabled={!editable || extra?.disabled}
      title={[l.description, l.attributes.length ? `Attributes: ${l.attributes.map((a) => a.name).join(", ")}` : ""].filter(Boolean).join("\n")}
      onClick={onClick} style={extra?.open ? { color: l.color } : undefined}>
      <span className="swatch" style={{ background: l.color ?? "#888" }} />
      <span className="name">{l.name}{extra?.on ? " ✓" : ""}</span>
      <span className="cam">{l.camera === "both" ? "" : l.camera}</span>
      {l.hotkey && <kbd>{l.hotkey.toUpperCase()}</kbd>}
    </button>
  );
  return (
    <>
      <div className="palette-group">
        <h4>Events <span className="faint tiny">at playhead</span></h4>
        {(schema.events ?? []).map((l) => item(l, () => onEvent(l)))}
      </div>
      <div className="palette-group">
        <h4>Segments <span className="faint tiny">press · press / hold</span></h4>
        {(schema.segments ?? []).map((l) => item(l, () => onSegment(l), { open: openSegment === l.key }))}
      </div>
      <div className="palette-group">
        <h4>Clip flags <span className="faint tiny">current clip</span></h4>
        {(schema.flags ?? []).map((l) => item(l, () => onFlag(l), { on: currentFlags.has(l.key), disabled: !inClip }))}
        {!inClip && <div className="faint tiny">Move the playhead into a clip to flag it.</div>}
      </div>
    </>
  );
}

// ---- attribute form ----------------------------------------------------------------------------
function AttrField({ def, value, onChange, disabled }: {
  def: AttributeDef; value: unknown; onChange(v: unknown): void; disabled: boolean;
}) {
  const missing = def.required && (value === undefined || value === null || value === "");
  const cls = `field${def.required ? " required" : ""}${missing ? " missing" : ""}`;
  if (def.type === "enum") {
    return (
      <label className={cls}><span>{def.name}</span>
        <select disabled={disabled} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">—</option>
          {(def.options ?? []).map((o) => <option key={o} value={o}>{o.replace(/_/g, " ")}</option>)}
        </select>
      </label>
    );
  }
  if (def.type === "bool") {
    return <label className="check"><input type="checkbox" disabled={disabled} checked={value === true} onChange={(e) => onChange(e.target.checked)} />{def.name}</label>;
  }
  if (def.type === "number") {
    return (
      <label className={cls}><span>{def.name}</span>
        <input type="number" disabled={disabled} value={typeof value === "number" ? value : ""}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
      </label>
    );
  }
  return (
    <label className={cls}><span>{def.name}</span>
      <TextCommit disabled={disabled} value={(value as string) ?? ""} onCommit={(v) => onChange(v || null)} />
    </label>
  );
}

function TextCommit({ value, onCommit, disabled, multiline, placeholder }: {
  value: string; onCommit(v: string): void; disabled: boolean; multiline?: boolean; placeholder?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => { setV(value); }, [value]);
  const commit = () => { if (v !== value) onCommit(v); };
  return multiline
    ? <textarea rows={3} disabled={disabled} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} />
    : <input disabled={disabled} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}

// ---- inspector -----------------------------------------------------------------------------------
export function Inspector({ ann, def, sameKind, editable, t, onPatch, onDelete, onSeek, problems }: {
  ann: Annotation; def: LabelDef | undefined; sameKind: LabelDef[]; editable: boolean; t: number;
  onPatch(p: AnnotationPatch): void; onDelete(): void; onSeek(t: number): void; problems: SubmitProblem[];
}) {
  const toast = useToast();
  const [history, setHistory] = useState<{ actor: string; action: string; at: string }[] | null>(null);
  useEffect(() => { setHistory(null); }, [ann.id]);
  const setAttr = (k: string, v: unknown) => {
    const next = { ...ann.attributes };
    if (v === null || v === undefined || v === "") delete next[k]; else next[k] = v;
    onPatch({ attributes: next });
  };
  return (
    <div className="panel-section col">
      <div className="row">
        <span className="swatch" style={{ background: def?.color ?? "#888" }} />
        <h3 className="grow ellipsis">{def?.name ?? ann.label}</h3>
        <span className="badge">{ann.kind}</span>
        {ann.rev === 0 && <span className="badge warn" title="Not saved yet">unsaved</span>}
      </div>
      {def?.description && <div className="muted small">{def.description}</div>}
      {problems.length > 0 && <div className="notice bad small">Required: {problems.map((p) => p.missing).join(", ")}</div>}
      <div className="row">
        <label className="field grow"><span>Label</span>
          <select disabled={!editable} value={ann.label} onChange={(e) => onPatch({ label: e.target.value, attributes: {} })}>
            {sameKind.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
          </select>
        </label>
        <label className="field" style={{ width: 100 }}><span>Camera</span>
          <select disabled={!editable} value={ann.camera} onChange={(e) => onPatch({ camera: e.target.value as AnnCamera })}>
            <option value="road">road</option><option value="driver">driver</option><option value="both">both</option>
          </select>
        </label>
      </div>
      {ann.kind !== "flag" && (
        <div className="row">
          <label className="field grow"><span>{ann.kind === "segment" ? "Start" : "Time"}</span>
            <div className="row">
              <button className="sm mono grow" onClick={() => onSeek(ann.t_start_s)} title="Seek here">{fmtTime(ann.t_start_s)}</button>
              <button className="sm" disabled={!editable} onClick={() => onPatch({ t_start_s: t })} title="Set to playhead">⤓</button>
            </div>
          </label>
          {ann.kind === "segment" && (
            <label className="field grow"><span>End</span>
              <div className="row">
                <button className="sm mono grow" onClick={() => ann.t_end_s !== null && onSeek(ann.t_end_s)}>{fmtTime(ann.t_end_s)}</button>
                <button className="sm" disabled={!editable || t <= ann.t_start_s} onClick={() => onPatch({ t_end_s: t })} title="Set to playhead">⤓</button>
              </div>
            </label>
          )}
        </div>
      )}
      <div className="row">
        <span className="small muted grow">Certainty <kbd>U</kbd></span>
        <div className="btn-group">
          <button className={ann.certainty === "sure" ? "active sm" : "sm"} disabled={!editable} onClick={() => onPatch({ certainty: "sure" })}>Sure</button>
          <button className={ann.certainty === "unsure" ? "active sm" : "sm"} disabled={!editable} onClick={() => onPatch({ certainty: "unsure" })}>Unsure</button>
        </div>
      </div>
      {(def?.attributes ?? []).map((a) => (
        <AttrField key={a.key} def={a} value={ann.attributes[a.key]} disabled={!editable} onChange={(v) => setAttr(a.key, v)} />
      ))}
      <label className="field"><span>Note</span>
        <TextCommit multiline disabled={!editable} value={ann.note} placeholder="Optional" onCommit={(v) => onPatch({ note: v })} />
      </label>
      <div className="row small faint">
        <span className="grow">by {ann.author} · rev {ann.rev} · {fmtDateTime(ann.updated_at)}</span>
        <button className="ghost sm" disabled={ann.rev === 0} onClick={() => {
          api.annotationHistory(ann.id).then(setHistory, (e) => toast.error(e));
        }}>History</button>
        <button className="danger sm" disabled={!editable} onClick={onDelete}>Delete <kbd>Del</kbd></button>
      </div>
      {history && (
        <div className="col small" style={{ gap: 2 }}>
          {history.map((h, i) => <div key={i} className="faint">{fmtDateTime(h.at)} · {h.actor} · {h.action}</div>)}
        </div>
      )}
    </div>
  );
}

// ---- list ----------------------------------------------------------------------------------------
export function AnnotationList({ list, labels, selectedId, onSelect, problems, filter, setFilter }: {
  list: Annotation[]; labels: Map<string, LabelDef>; selectedId: string | null; onSelect(a: Annotation): void;
  problems: Set<string>; filter: string; setFilter(f: string): void;
}) {
  const shown = list.filter((a) => !filter || a.kind === filter || (filter === "unsure" && a.certainty === "unsure"));
  return (
    <>
      <div className="panel-section row">
        <h4 className="grow">Labels · {list.length}</h4>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ padding: "2px 6px" }}>
          <option value="">All</option><option value="event">Events</option><option value="segment">Segments</option>
          <option value="flag">Flags</option><option value="unsure">Unsure</option>
        </select>
      </div>
      <ul className="ann-list">
        {shown.map((a) => {
          const d = labels.get(`${groupOf(a.kind)}:${a.label}`);
          return (
            <li key={a.id} className={`${a.id === selectedId ? "sel" : ""} ${problems.has(a.id) ? "problem" : ""}`} onClick={() => onSelect(a)}>
              <span className="swatch" style={{ background: d?.color ?? "#888" }} />
              <span className="grow ellipsis">{d?.name ?? a.label}{a.certainty === "unsure" ? " ?" : ""}</span>
              <span className="mono faint tiny">{a.kind === "flag" ? "clip" : fmtTime(a.t_start_s, false)}{a.kind === "segment" ? `–${fmtTime(a.t_end_s, false)}` : ""}</span>
              {a.rev === 0 && <span className="dot warn" title="saving" />}
            </li>
          );
        })}
        {shown.length === 0 && <li className="faint" style={{ cursor: "default" }}>Nothing here yet.</li>}
      </ul>
    </>
  );
}
