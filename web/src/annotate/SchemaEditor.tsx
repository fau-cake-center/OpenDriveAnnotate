import { useEffect, useMemo, useState } from "react";

import { api, errorMessage } from "../api/client";
import type { LabelDef, Project, SchemaDefinition } from "../api/types";
import { useAuth } from "../components/auth";
import { ErrorBox, Loading, useAsync, useToast } from "../components/ui";
import { fmtDateTime } from "../lib/format";

function LabelColumn({ title, items }: { title: string; items: LabelDef[] }) {
  return (
    <div className="card col" style={{ gap: 6 }}>
      <h4>{title} · {items.length}</h4>
      {items.map((l) => (
        <div key={l.key} className="col" style={{ gap: 2, paddingBottom: 6, borderBottom: "1px dashed var(--line)" }}>
          <div className="row">
            <span className="swatch" style={{ background: l.color ?? "#888" }} />
            <b className="grow">{l.name}</b>
            <span className="faint tiny">{l.camera}</span>
            {l.hotkey && <kbd>{l.hotkey.toUpperCase()}</kbd>}
          </div>
          <code className="faint tiny">{l.key}</code>
          {l.description && <div className="muted small">{l.description}</div>}
          {l.attributes.map((a) => (
            <div key={a.key} className="tiny muted">
              • {a.name}{a.required ? " *" : ""}: {a.type === "enum" ? (a.options ?? []).join(" | ") : a.type}
            </div>
          ))}
        </div>
      ))}
      {items.length === 0 && <div className="faint small">none</div>}
    </div>
  );
}

export function SchemaPreview({ def }: { def: SchemaDefinition }) {
  return (
    <div className="schema-preview">
      <LabelColumn title="Events (instants)" items={def.events ?? []} />
      <LabelColumn title="Segments (ranges)" items={def.segments ?? []} />
      <LabelColumn title="Clip flags (quality)" items={def.flags ?? []} />
    </div>
  );
}

export function SchemaTab({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const versions = useAsync(() => api.schemas(project.id), [project.id]);
  const [viewV, setViewV] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const current = versions.data?.[0];
  const shown = versions.data?.find((v) => v.version === viewV) ?? current;

  useEffect(() => { if (current && viewV === null) setViewV(current.version); }, [current, viewV]);

  const parsed = useMemo((): { def: SchemaDefinition | null; error: string | null } => {
    if (!editing) return { def: null, error: null };
    try {
      const d = JSON.parse(text) as SchemaDefinition;
      return { def: d, error: null };
    } catch (e) {
      return { def: null, error: e instanceof Error ? e.message : "invalid JSON" };
    }
  }, [text, editing]);

  async function save() {
    if (!parsed.def) return;
    setErr(null);
    try {
      const r = await api.newSchema(project.id, parsed.def, note);
      toast.show(`Saved schema v${r.version}. Existing tasks keep their version until upgraded.`, "success");
      setEditing(false);
      setViewV(r.version);
      versions.reload();
      onSaved();
    } catch (e) {
      setErr(errorMessage(e));
    }
  }

  async function loadTemplate() {
    try {
      setText(JSON.stringify(await api.schemaTemplate(), null, 2));
    } catch (e) {
      toast.error(e);
    }
  }

  if (versions.error) return <ErrorBox error={versions.error} retry={versions.reload} />;
  if (!versions.data) return <Loading />;
  return (
    <div className="col gap-lg">
      <div className="row">
        <select value={viewV ?? ""} onChange={(e) => setViewV(Number(e.target.value))} disabled={editing}>
          {versions.data.map((v) => <option key={v.version} value={v.version}>v{v.version} — {v.note || "no note"} ({v.created_by}, {fmtDateTime(v.created_at)})</option>)}
        </select>
        <span className="spacer" />
        {isAdmin && !editing && shown && (
          <button className="primary" onClick={() => { setText(JSON.stringify(shown.definition, null, 2)); setNote(""); setEditing(true); }}>
            Edit as new version
          </button>
        )}
      </div>
      {editing ? (
        <div className="col">
          <div className="notice info small">
            Edit the JSON below. Keys must be <code>snake_case</code>; hotkeys are single letters/digits and must not collide with
            playback keys (J K L H M N C V I Y). Changing a definition's wording? Bump the version so labels stay traceable.
          </div>
          <div className="row" style={{ alignItems: "stretch" }}>
            <textarea className="code grow" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {parsed.error && <div className="notice bad small">JSON: {parsed.error}</div>}
          {err && <div className="notice bad small">Server rejected the schema: {err}</div>}
          <div className="row">
            <input className="grow" placeholder="What changed? (stored with the version)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button onClick={() => void loadTemplate()}>Load default template</button>
            <button onClick={() => setEditing(false)}>Cancel</button>
            <button className="primary" disabled={!parsed.def} onClick={() => void save()}>Save new version</button>
          </div>
          {parsed.def && <SchemaPreview def={parsed.def} />}
        </div>
      ) : shown ? <SchemaPreview def={shown.definition} /> : null}
    </div>
  );
}
