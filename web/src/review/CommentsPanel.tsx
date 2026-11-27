import { forwardRef, useImperativeHandle, useRef, useState } from "react";

import { api } from "../api/client";
import type { Comment } from "../api/types";
import { useToast } from "../components/ui";
import { fmtDateTime, fmtTime } from "../lib/format";

export interface CommentsHandle { focusAt(t: number): void }

export const CommentsPanel = forwardRef<CommentsHandle, {
  taskId: string; comments: Comment[]; setComments(f: (c: Comment[]) => Comment[]): void; t: number; onSeek(t: number): void;
  selectedAnnotationId: string | null;
}>(function CommentsPanel({ taskId, comments, setComments, t, onSeek, selectedAnnotationId }, ref) {
  const toast = useToast();
  const [body, setBody] = useState("");
  const [at, setAt] = useState<number | null>(null);
  const [aboutSel, setAboutSel] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(ref, () => ({
    focusAt(tt: number) {
      setAt(tt);
      setTimeout(() => input.current?.focus(), 0);
    },
  }));

  async function post() {
    if (!body.trim()) return;
    try {
      const c = await api.addComment(taskId, { body: body.trim(), t_s: at ?? t, annotation_id: aboutSel ? selectedAnnotationId : null });
      setComments((xs) => (xs.some((x) => x.id === c.id) ? xs : [...xs, c]));
      setBody("");
      setAt(null);
    } catch (e) {
      toast.error(e);
    }
  }

  async function resolve(c: Comment) {
    try {
      const r = await api.resolveComment(c.id);
      setComments((xs) => xs.map((x) => (x.id === r.id ? r : x)));
    } catch (e) {
      toast.error(e);
    }
  }

  const list = [...comments].filter((c) => showResolved || !c.resolved).sort((a, b) => (a.t_s ?? 0) - (b.t_s ?? 0));
  const open = comments.filter((c) => !c.resolved).length;
  return (
    <div>
      <div className="panel-section col">
        <textarea ref={input} rows={3} placeholder="Comment for the team or the reviewer (Ctrl+Enter to post)" value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void post(); } if (e.key === "Escape") (e.target as HTMLElement).blur(); }} />
        <div className="row">
          <span className="small muted grow">at <span className="mono">{fmtTime(at ?? t)}</span></span>
          {selectedAnnotationId && <label className="check tiny"><input type="checkbox" checked={aboutSel} onChange={(e) => setAboutSel(e.target.checked)} />about selected label</label>}
          <button className="primary sm" disabled={!body.trim()} onClick={() => void post()}>Post</button>
        </div>
      </div>
      <div className="panel-section row">
        <h4 className="grow">Comments · {open} open</h4>
        <label className="check tiny"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />show resolved</label>
      </div>
      {list.length === 0 && <div className="empty small">No comments. Press <kbd>C</kbd> to comment at the playhead.</div>}
      {list.map((c) => (
        <div key={c.id} className="panel-section col" style={{ gap: 4, opacity: c.resolved ? 0.55 : 1 }}>
          <div className="row small">
            <b>{c.author}</b>
            {c.t_s !== null && <button className="ghost sm mono" onClick={() => onSeek(c.t_s!)}>{fmtTime(c.t_s)}</button>}
            {c.annotation_id && <span className="badge">label</span>}
            <span className="grow faint tiny">{fmtDateTime(c.created_at)}</span>
            <button className="ghost sm" onClick={() => void resolve(c)}>{c.resolved ? "Reopen" : "Resolve"}</button>
          </div>
          <div style={{ whiteSpace: "pre-wrap" }}>{c.body}</div>
        </div>
      ))}
    </div>
  );
});
