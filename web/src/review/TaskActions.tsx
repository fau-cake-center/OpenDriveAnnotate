import { useState } from "react";

import { ApiError, api } from "../api/client";
import type { SubmitProblem, Task } from "../api/types";
import { useAuth } from "../components/auth";
import { Modal, useToast } from "../components/ui";
import { fmtTime } from "../lib/format";

export function TaskActions({ task, onTask, onProblems, pending, flushPending }: {
  task: Task; onTask(t: Task): void; onProblems(p: SubmitProblem[]): void; pending: number; flushPending(): void;
}) {
  const { user, isReviewer, isAdmin } = useAuth();
  const toast = useToast();
  const [reviewing, setReviewing] = useState<"accept" | "reject" | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const isAssignee = task.assignee === user?.name;
  const canSubmit = (isAssignee || isAdmin) && ["todo", "in_progress", "rejected"].includes(task.status);
  const canReview = isReviewer && task.status === "submitted" && (!isAssignee || isAdmin);

  async function submit() {
    if (pending > 0) {
      flushPending();
      toast.show("Saving pending changes first — try again in a moment.", "warn");
      return;
    }
    setBusy(true);
    try {
      const t = await api.submit(task.id);
      onProblems([]);
      onTask(t);
      toast.show("Submitted for review", "success");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && typeof e.detail === "object" && e.detail && "problems" in e.detail) {
        const probs = (e.detail as { problems: SubmitProblem[] }).problems;
        onProblems(probs);
        toast.show(`${probs.length} label(s) are missing required attributes — they are highlighted in the list.`, "error", 6000);
      } else toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  async function doReview() {
    if (!reviewing) return;
    setBusy(true);
    try {
      const t = await api.review(task.id, reviewing, comment);
      onTask(t);
      toast.show(reviewing === "accept" ? "Accepted" : "Sent back to the annotator", "success");
      setReviewing(null);
      setComment("");
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    try {
      onTask(await api.reopen(task.id));
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <>
      {canSubmit && <button className="primary" disabled={busy} onClick={() => void submit()}>Submit for review</button>}
      {canReview && <>
        <button className="ok" onClick={() => setReviewing("accept")}>Accept</button>
        <button className="danger" onClick={() => setReviewing("reject")}>Reject</button>
      </>}
      {isAdmin && ["submitted", "accepted", "rejected"].includes(task.status) && <button className="sm ghost" onClick={() => void reopen()}>Reopen</button>}
      {reviewing && (
        <Modal title={reviewing === "accept" ? "Accept task" : "Reject task"} onClose={() => setReviewing(null)} footer={<>
          <button onClick={() => setReviewing(null)}>Cancel</button>
          <button className={reviewing === "accept" ? "ok" : "danger"} disabled={busy || (reviewing === "reject" && !comment.trim())}
            onClick={() => void doReview()}>{reviewing === "accept" ? "Accept" : "Reject"}</button>
        </>}>
          <label className="field"><span>{reviewing === "reject" ? "What needs to change? (required)" : "Comment (optional)"}</span>
            <textarea autoFocus rows={4} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
          <div className="faint small">Tip: leave time-anchored comments (C) on specific moments before rejecting.</div>
        </Modal>
      )}
    </>
  );
}

export function ProblemsList({ problems, onJump }: { problems: SubmitProblem[]; onJump(p: SubmitProblem): void }) {
  if (!problems.length) return null;
  return (
    <div className="panel-section col" style={{ gap: 4 }}>
      <div className="notice bad small">Fill in required attributes before submitting:</div>
      {problems.map((p, i) => (
        <button key={i} className="pal-item" onClick={() => onJump(p)}>
          <span className="name">{p.label} · <b>{p.missing}</b></span><span className="mono tiny">{fmtTime(p.t_start_s, false)}</span>
        </button>
      ))}
    </div>
  );
}
