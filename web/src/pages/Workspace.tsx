import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api } from "../api/client";
import type { Annotation, AnnotationPatch, Camera, Comment, LabelDef, SubmitProblem, Task, TaskDetail } from "../api/types";
import { AnnotationList, Inspector, Palette } from "../annotate/Panels";
import { groupOf, labelIndex, Timeline, type Peer } from "../annotate/Timeline";
import { TripPanel } from "../annotate/TripPanel";
import { useAnnotations } from "../annotate/useAnnotations";
import { useAuth } from "../components/auth";
import { TopBar } from "../components/Shell";
import { ErrorBox, Loading, Modal, StatusBadge, useAsync, useToast } from "../components/ui";
import { fmtTime, isTyping, wallClock } from "../lib/format";
import { clipRef, islands as toIslands, recordingSpan, round3 } from "../lib/timeline";
import { DualPlayer, type Layout } from "../player/DualPlayer";
import { FPS, usePlayer } from "../player/usePlayer";
import { CommentsPanel, type CommentsHandle } from "../review/CommentsPanel";
import { ProblemsList, TaskActions } from "../review/TaskActions";
import { LivePanel } from "../session/LivePanel";
import { useLiveSession } from "../session/useLiveSession";

const RATES = [0.25, 0.5, 1, 1.5, 2, 4];
type RightTab = "labels" | "trip" | "comments" | "live" | "guide";

export default function Workspace() {
  const { tid = "" } = useParams();
  const detail = useAsync(() => api.task(tid), [tid]);
  if (detail.error) {
    return <div className="app"><TopBar crumbs={<Link to="/">Projects</Link>} /><main className="page"><ErrorBox error={detail.error} retry={detail.reload} /></main></div>;
  }
  if (!detail.data) return <div className="app"><TopBar /><Loading label="Loading task…" /></div>;
  return <WorkspaceInner key={tid} d={detail.data} reload={detail.reload} />;
}

function WorkspaceInner({ d, reload }: { d: TaskDetail; reload: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [task, setTask] = useState<Task>(d.task);
  const rec = d.recording;
  const schema = d.schema.definition;
  const editable = d.can_edit && (user?.role === "admin" || (task.status !== "accepted" && !(task.status === "submitted" && user?.role === "annotator")));
  const isl = useMemo(() => toIslands(rec.clips), [rec.clips]);
  const span = useMemo(() => recordingSpan(isl, rec.duration_s), [isl, rec.duration_s]);
  const player = usePlayer(task.id, rec.clips, isl, span);
  const store = useAnnotations(task.id, d.annotations, d.schema.version, {
    error: (m) => toast.show(m, "error", 6000), info: (m) => toast.show(m, "warn"),
  });
  const labels = useMemo(() => labelIndex(schema), [schema]);
  const comments = useAsync(() => api.comments(task.id), [task.id]);
  const setComments = useCallback((f: (c: Comment[]) => Comment[]) => comments.setData((prev) => f(prev ?? [])), [comments]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openSeg, setOpenSeg] = useState<{ label: string; start: number; downAt: number; key: string } | null>(null);
  const [problems, setProblems] = useState<SubmitProblem[]>([]);
  const [layout, setLayout] = useState<Layout>(() => (localStorage.getItem("oda.layout") as Layout) || "side");
  const [mainCam, setMainCam] = useState<Camera>(() => (localStorage.getItem("oda.mainCam") as Camera) || "road");
  const [tab, setTab] = useState<RightTab>("labels");
  const [liveOn, setLiveOn] = useState(false);
  const [help, setHelp] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [listFilter, setListFilter] = useState("");
  const [showGuide, setShowGuide] = useState(true);
  const commentsRef = useRef<CommentsHandle>(null);
  const lastActivity = useRef(Date.now());

  useEffect(() => { localStorage.setItem("oda.layout", layout); }, [layout]);
  useEffect(() => { localStorage.setItem("oda.mainCam", mainCam); }, [mainCam]);

  const say = (msg: string) => setFlash(`${msg}|${Date.now()}`);
  const touch = () => { lastActivity.current = Date.now(); };

  // ---- live session ------------------------------------------------------------------------
  const live = useLiveSession(task.id, liveOn, player, {
    onAnnotation: (a, by) => { if (by !== user?.name) store.applyRemote(a); },
    onComment: (c) => setComments((xs) => (xs.some((x) => x.id === c.id) ? xs.map((x) => (x.id === c.id ? c : x)) : [...xs, c])),
    onTask: (t) => setTask((cur) => ({ ...cur, status: t.status, submitted_at: t.submitted_at })),
    onInfo: (m) => toast.show(m, "info", 2500),
  });
  const peers: Peer[] = live.members.filter((m) => m.conn_id !== live.myId)
    .map((m) => ({ id: m.conn_id, name: m.name, color: m.color, t: m.presence.t ?? null }));

  /** User-initiated transport: applies locally and broadcasts when allowed. */
  const guardFollow = () => {
    if (live.connected && live.follow && !live.canControl) {
      live.setFollow(false);
      toast.show("Stopped following the host so you can navigate on your own.", "info");
    }
  };
  const ctl = {
    play: () => { guardFollow(); player.play(); live.sendControl("play", player.getTime()); },
    pause: () => { guardFollow(); player.pause(); live.sendControl("pause", player.getTime()); },
    toggle: () => (player.isPlaying() ? ctl.pause() : ctl.play()),
    seek: (t: number) => { guardFollow(); player.seek(t); live.sendControl("seek", t); },
    step: (dt: number) => { guardFollow(); player.step(dt); live.sendControl("pause", player.getTime() + dt); },
    rate: (r: number) => { guardFollow(); player.setRate(r); live.sendControl("rate", player.getTime(), r); },
    next: () => { guardFollow(); player.nextClip(); setTimeout(() => live.sendControl("seek", player.getTime()), 50); },
    prev: () => { guardFollow(); player.prevClip(); setTimeout(() => live.sendControl("seek", player.getTime()), 50); },
  };

  // ---- annotation helpers -----------------------------------------------------------------
  const author = user?.name ?? "me";
  const createAt = (kind: "event" | "segment" | "flag", def: LabelDef, t0: number, t1: number | null) => {
    if (!editable) { toast.show("This task is read-only for you.", "warn"); return; }
    const ref = clipRef(isl, t0);
    const a = store.create({
      kind, label: def.key, camera: def.camera, t_start_s: round3(t0), t_end_s: t1 === null ? null : round3(t1),
      ...ref,
    }, author);
    setSelectedId(a.id);
    touch();
    say(`${def.name}${kind === "segment" ? ` ${fmtTime(t0, false)}–${fmtTime(t1, false)}` : ""}`);
    if (def.attributes.some((x) => x.required)) setTab("labels");
  };

  const addEvent = (def: LabelDef) => createAt("event", def, player.getTime(), null);
  const toggleSegment = (def: LabelDef, key = "") => {
    const t = player.getTime();
    if (openSeg && openSeg.label === def.key) {
      const [s, e] = openSeg.start <= t ? [openSeg.start, t] : [t, openSeg.start];
      setOpenSeg(null);
      if (e - s < 0.05) { toast.show("Segment too short — move the playhead before closing it.", "warn"); return; }
      createAt("segment", def, s, e);
    } else {
      if (!editable) { toast.show("This task is read-only for you.", "warn"); return; }
      setOpenSeg({ label: def.key, start: t, downAt: Date.now(), key });
      say(`${def.name} started — press again to end`);
    }
  };
  const applyFlag = (def: LabelDef) => {
    const island = player.island;
    if (!island) { toast.show("Move the playhead into a clip to flag it.", "warn"); return; }
    const existing = store.list.find((a) => a.kind === "flag" && a.label === def.key && a.clip_id === island.id);
    if (existing) { setSelectedId(existing.id); setTab("labels"); return; }
    if (!editable) return;
    const a = store.create({ kind: "flag", label: def.key, camera: def.camera, t_start_s: round3(island.start), clip_id: island.id, clip_t_s: 0 }, author);
    setSelectedId(a.id);
    say(`Clip ${island.index + 1}: ${def.name}`);
  };

  const editAnn = (id: string, patch: AnnotationPatch) => {
    const a = store.byId.get(id);
    if (!a || !editable) return;
    const p: AnnotationPatch = { ...patch };
    if (a.kind !== "flag" && patch.t_start_s !== undefined) Object.assign(p, clipRef(isl, patch.t_start_s));
    store.update(id, p);
    touch();
  };

  const selected = selectedId ? store.byId.get(selectedId) ?? null : null;
  const selDef = selected ? labels.get(`${groupOf(selected.kind)}:${selected.label}`) : undefined;
  const sameKind = selected ? schema[groupOf(selected.kind)] ?? [] : [];
  const problemIds = useMemo(() => new Set(problems.map((p) => p.annotation_id)), [problems]);
  const flaggedClips = useMemo(() => new Set(store.list.filter((a) => a.kind === "flag" && a.clip_id).map((a) => a.clip_id!)), [store.list]);
  const currentFlags = useMemo(() => new Set(store.list.filter((a) => a.kind === "flag" && a.clip_id === player.island?.id).map((a) => a.label)),
    [store.list, player.island]);

  const selectAnn = (a: Annotation) => {
    setSelectedId(a.id);
    setTab("labels");
    ctl.seek(a.kind === "flag" ? (isl.find((i) => i.id === a.clip_id)?.start ?? a.t_start_s) : a.t_start_s);
  };

  // ---- keyboard -----------------------------------------------------------------------------
  const hotkeys = useMemo(() => {
    const m = new Map<string, { group: "events" | "segments" | "flags"; def: LabelDef }>();
    (["events", "segments", "flags"] as const).forEach((g) => (schema[g] ?? []).forEach((def) => { if (def.hotkey) m.set(def.hotkey.toLowerCase(), { group: g, def }); }));
    return m;
  }, [schema]);

  const kb = useRef<(e: KeyboardEvent, up: boolean) => void>(() => undefined);
  kb.current = (e, up) => {
    if (isTyping(e) || help && e.key !== "Escape" && e.key !== "?" && e.key.toLowerCase() !== "h") return;
    const k = e.key.toLowerCase();
    if (up) {
      // hold-to-mark: a long press of a segment hotkey closes the segment on key release
      if (openSeg && openSeg.key === k && Date.now() - openSeg.downAt > 450) {
        const h = hotkeys.get(k);
        if (h) toggleSegment(h.def);
      }
      return;
    }
    if (e.repeat && !["arrowleft", "arrowright", ",", "."].includes(k)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k === "z") { e.preventDefault(); void (e.shiftKey ? store.redo() : store.undo()).then((l) => l && say(`${e.shiftKey ? "Redo" : "Undo"} ${l}`)).catch((er) => toast.error(er)); return; }
    if (ctrl && k === "y") { e.preventDefault(); void store.redo().then((l) => l && say(`Redo ${l}`)); return; }
    if (ctrl || e.altKey) return;
    touch();
    switch (k) {
      case " ": e.preventDefault(); ctl.toggle(); return;
      case "k": ctl.pause(); ctl.rate(1); return;
      case "l": {
        if (!player.isPlaying()) { ctl.rate(1); ctl.play(); } else ctl.rate(player.rate >= 4 ? 4 : player.rate >= 2 ? 4 : 2);
        return;
      }
      case "j": {
        if (player.isPlaying() && player.rate > 1) ctl.rate(player.rate / 2);
        else ctl.seek(player.getTime() - 5);
        return;
      }
      case "arrowleft": case ",": e.preventDefault(); ctl.step(e.shiftKey ? -1 : -1 / FPS); return;
      case "arrowright": case ".": e.preventDefault(); ctl.step(e.shiftKey ? 1 : 1 / FPS); return;
      case "[": ctl.prev(); return;
      case "]": ctl.next(); return;
      case "home": ctl.seek(span.start); return;
      case "end": ctl.seek(span.end); return;
      case "escape": setOpenSeg(null); setSelectedId(null); setHelp(false); return;
      case "h": case "?": setHelp((x) => !x); return;
      case "c": e.preventDefault(); setTab("comments"); setTimeout(() => commentsRef.current?.focusAt(player.getTime()), 0); return;
      case "v": setLayout((l) => (l === "side" ? "pip" : l === "pip" ? "single" : "side")); return;
      case "i": setMainCam((c) => (c === "road" ? "driver" : "road")); return;
      case "u":
        if (selected && editable) { store.update(selected.id, { certainty: selected.certainty === "sure" ? "unsure" : "sure" }); say(selected.certainty === "sure" ? "Unsure" : "Sure"); }
        return;
      case "delete": case "backspace":
        if (selected && editable) { e.preventDefault(); store.remove(selected.id); setSelectedId(null); say("Deleted (Ctrl+Z to undo)"); }
        return;
      case "tab": {
        e.preventDefault();
        const xs = store.list;
        if (!xs.length) return;
        const i = selected ? xs.findIndex((a) => a.id === selected.id) : -1;
        const n = xs[(i + (e.shiftKey ? -1 : 1) + xs.length) % xs.length];
        selectAnn(n);
        return;
      }
    }
    const h = hotkeys.get(k);
    if (!h) return;
    e.preventDefault();
    if (h.group === "events") addEvent(h.def);
    else if (h.group === "segments") toggleSegment(h.def, k);
    else applyFlag(h.def);
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => kb.current(e, false);
    const upH = (e: KeyboardEvent) => kb.current(e, true);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", upH);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", upH); };
  }, []);

  // ---- time-spent heartbeat ------------------------------------------------------------------
  useEffect(() => {
    if (task.assignee !== user?.name) return;
    const h = setInterval(() => {
      const active = player.isPlaying() || Date.now() - lastActivity.current < 60_000;
      if (document.visibilityState === "visible" && active) void api.addTime(task.id, 30).catch(() => undefined);
    }, 30_000);
    return () => clearInterval(h);
  }, [task.id, task.assignee, user?.name, player]);

  // warn before leaving with unsaved changes
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (store.status.pending > 0) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [store.status.pending]);

  async function upgrade() {
    try { await api.upgradeSchema(task.id); reload(); } catch (e) { toast.error(e); }
  }

  const island = player.island;
  const clipLocal = island ? player.t - island.start : null;
  const lastReview = d.reviews[d.reviews.length - 1];
  const st = store.status;

  return (
    <div className="app">
      <TopBar crumbs={<>
        <Link to="/">Projects</Link><span className="sep">/</span>
        <Link to={`/projects/${d.project.id}`}>{d.project.name}</Link><span className="sep">/</span>
        <b>{task.alias}</b>
      </>} />
      <div className="ws-bar">
        <StatusBadge status={task.status} />
        <span className="small muted">{rec.kind === "trip" ? "Trip" : "Video session"} · {rec.local_date ?? "–"} · case {rec.case_code} ·
          assignee <b>{task.assignee ?? "—"}</b>{task.overlap_of ? " · 2nd annotator" : ""} · schema v{d.schema.version}</span>
        <span className="spacer" />
        <span className="status-pill" title={st.message}>
          {st.state === "saved" && <><span className="dot ok" />Saved</>}
          {st.state === "saving" && <><span className="spinner" style={{ width: 12, height: 12 }} />Saving{st.pending ? ` · ${st.pending}` : ""}</>}
          {st.state === "offline" && <><span className="dot bad" />Offline · {st.pending} pending <button className="sm" onClick={store.retry}>Retry</button></>}
          {st.state === "error" && <><span className="dot bad" />Save error</>}
        </span>
        <button className="sm ghost" disabled={!store.canUndo} onClick={() => void store.undo().catch((e) => toast.error(e))} title="Undo (Ctrl+Z)">↶</button>
        <button className="sm ghost" disabled={!store.canRedo} onClick={() => void store.redo().catch((e) => toast.error(e))} title="Redo (Ctrl+Shift+Z)">↷</button>
        <button className={`sm ${liveOn ? "active" : ""}`} onClick={() => { setLiveOn(!liveOn); if (!liveOn) setTab("live"); }}>
          {liveOn ? `● Live · ${live.members.length}` : "Live session"}</button>
        <button className="sm ghost" onClick={() => setHelp(true)} title="Keyboard shortcuts (H)">⌨ Shortcuts</button>
        <TaskActions task={task} onTask={(t) => setTask((cur) => ({ ...cur, ...t }))} onProblems={(p) => { setProblems(p); if (p.length) setTab("labels"); }}
          pending={st.pending} flushPending={store.retry} />
      </div>
      {d.schema.latest_version > d.schema.version && editable && (
        <div className="notice warn row" style={{ borderRadius: 0 }}>
          <span className="grow">This task uses label schema v{d.schema.version}; v{d.schema.latest_version} is available. Existing labels are kept.</span>
          <button className="sm" onClick={() => void upgrade()}>Switch to v{d.schema.latest_version}</button>
        </div>
      )}
      {task.status === "rejected" && lastReview && (
        <div className="notice bad" style={{ borderRadius: 0 }}><b>Sent back by {lastReview.reviewer}:</b> {lastReview.comment || "no comment"}</div>
      )}
      {!editable && (
        <div className="notice info" style={{ borderRadius: 0 }}>
          Read-only{task.status === "accepted" ? " — this task was accepted" : task.status === "submitted" ? " — waiting for review" : ""}. You can still comment and join live sessions.
        </div>
      )}
      <div className="ws">
        <aside className="ws-left">
          <Palette schema={schema} editable={editable} openSegment={openSeg?.label ?? null} inClip={!!island} currentFlags={currentFlags}
            onEvent={addEvent} onSegment={(def) => toggleSegment(def)} onFlag={applyFlag} />
          <div className="palette-group faint tiny">Press <kbd>H</kbd> for all shortcuts.</div>
        </aside>

        <section className="ws-center">
          {rec.clips.length === 0 ? <div className="center-fill">This recording has no playable clips.</div> : (
            <DualPlayer player={player} layout={layout} mainCam={mainCam} islands={isl} flash={flash} />
          )}
          <div className="transport">
            <button className="icon" onClick={ctl.prev} title="Previous clip ([)">⏮</button>
            <button className="icon" onClick={() => ctl.step(-1 / FPS)} title="Back one frame (←)">◀︎|</button>
            <button className="primary icon" style={{ width: 40, justifyContent: "center" }} onClick={ctl.toggle} title="Play / pause (Space)">{player.playing ? "❚❚" : "▶"}</button>
            <button className="icon" onClick={() => ctl.step(1 / FPS)} title="Forward one frame (→)">|▶︎</button>
            <button className="icon" onClick={ctl.next} title="Next clip (])">⏭</button>
            <select value={player.rate} onChange={(e) => ctl.rate(Number(e.target.value))} title="Playback rate (J/K/L)">
              {RATES.map((r) => <option key={r} value={r}>{r}×</option>)}
            </select>
            <span className="time"><b>{fmtTime(player.t)}</b> <span className="faint">/ {fmtTime(span.end, false)}</span></span>
            <span className="small muted">
              {island ? <>clip {island.index + 1}/{isl.length} · <span className="mono">{fmtTime(clipLocal)}</span></> : player.inGap ? "no video" : ""}
              {" · "}<span title={rec.time_basis ?? ""}>{wallClock(rec.started_at, player.t)}</span>
            </span>
            <span className="spacer" />
            {openSeg && <span className="badge warn">● {labels.get(`segments:${openSeg.label}`)?.name} since {fmtTime(openSeg.start, false)}</span>}
            <div className="btn-group">
              <button className={`sm ${layout === "side" ? "active" : ""}`} onClick={() => setLayout("side")} title="Side by side (V)">▥</button>
              <button className={`sm ${layout === "pip" ? "active" : ""}`} onClick={() => setLayout("pip")} title="Picture in picture (V)">◲</button>
              <button className={`sm ${layout === "single" ? "active" : ""}`} onClick={() => setLayout("single")} title="Single camera (V)">▢</button>
            </div>
            <button className="sm" onClick={() => setMainCam(mainCam === "road" ? "driver" : "road")} title="Swap main camera (I)">⇄ {mainCam}</button>
          </div>
          <Timeline span={span} islands={isl} currentIslandId={island?.id ?? null} t={player.t} playing={player.playing}
            schema={schema} annotations={store.list} selectedId={selectedId} openSegment={openSeg}
            comments={comments.data ?? []} peers={peers} flaggedClips={flaggedClips} editable={editable}
            onSeek={(t) => ctl.seek(t)} onSelect={(id) => { setSelectedId(id); if (id) setTab("labels"); }} onEdit={editAnn} />
        </section>

        <aside className="ws-right">
          <div className="tabs small">
            {([["labels", `Labels · ${store.list.length}`], ["trip", "Trip"], ["comments", `Comments${comments.data?.filter((c) => !c.resolved).length ? ` · ${comments.data.filter((c) => !c.resolved).length}` : ""}`],
              ["live", liveOn ? `Live · ${live.members.length}` : "Live"], ["guide", "Guide"]] as [RightTab, string][]).map(([k, l]) => (
              <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>
          <div className="tab-body">
            {tab === "labels" && <>
              <ProblemsList problems={problems} onJump={(p) => { const a = store.byId.get(p.annotation_id); if (a) selectAnn(a); }} />
              {selected ? (
                <Inspector ann={selected} def={selDef} sameKind={sameKind} editable={editable} t={player.t}
                  problems={problems.filter((p) => p.annotation_id === selected.id && (selected.attributes[p.missing] === undefined))}
                  onPatch={(p) => editAnn(selected.id, p)} onDelete={() => { store.remove(selected.id); setSelectedId(null); }}
                  onSeek={(t) => ctl.seek(t)} />
              ) : (
                <div className="panel-section faint small">Select a label on the timeline or in the list to edit it. Tab / Shift+Tab cycles through labels.</div>
              )}
              <AnnotationList list={store.list} labels={new Map([...labels].map(([k, v]) => [k, v]))} selectedId={selectedId}
                onSelect={selectAnn} problems={problemIds} filter={listFilter} setFilter={setListFilter} />
            </>}
            {tab === "trip" && <TripPanel rec={rec} tel={d.telemetry} blind={d.project.blind && user?.role !== "admin"} />}
            {tab === "comments" && <CommentsPanel ref={commentsRef} taskId={task.id} comments={comments.data ?? []} setComments={setComments}
              t={player.t} onSeek={(t) => ctl.seek(t)} selectedAnnotationId={selectedId} />}
            {tab === "live" && <LivePanel live={live} enabled={liveOn} setEnabled={setLiveOn} t={player.t} onSeek={(t) => ctl.seek(t)} />}
            {tab === "guide" && (
              <div className="panel-section col">
                <div className="row"><h3 className="grow">Guidelines</h3><button className="ghost sm" onClick={() => setShowGuide(!showGuide)}>{showGuide ? "Collapse" : "Expand"}</button></div>
                {showGuide && <div style={{ whiteSpace: "pre-wrap" }} className="small">{d.project.guidelines || "No project guidelines yet."}</div>}
                <h4 className="mt">Label definitions</h4>
                {(["events", "segments", "flags"] as const).map((g) => (schema[g] ?? []).map((l) => (
                  <div key={`${g}:${l.key}`} className="col small" style={{ gap: 2 }}>
                    <div className="row"><span className="swatch" style={{ background: l.color ?? "#888" }} /><b className="grow">{l.name}</b>{l.hotkey && <kbd>{l.hotkey.toUpperCase()}</kbd>}</div>
                    {l.description && <div className="muted">{l.description}</div>}
                  </div>
                )))}
                <div className="notice small mt">Use <b>Unsure</b> (U) instead of guessing. It is reported separately in agreement statistics.</div>
              </div>
            )}
          </div>
        </aside>
      </div>
      {help && <HelpOverlay onClose={() => setHelp(false)} schema={schema} />}
    </div>
  );
}

function HelpOverlay({ onClose, schema }: { onClose: () => void; schema: TaskDetail["schema"]["definition"] }) {
  const rows: [string, string][] = [
    ["Space", "Play / pause"], ["K", "Pause (rate 1×)"], ["L", "Play · press again for 2× / 4×"], ["J", "Slow down · or back 5 s"],
    ["← / → or , / .", "One frame back / forward"], ["Shift + ← / →", "One second back / forward"], ["[ / ]", "Previous / next clip"],
    ["Home / End", "Start / end of recording"], ["Event hotkey", "Drop event at playhead"],
    ["Segment hotkey", "Press to start, press again to end · or hold"], ["Flag hotkey", "Flag the current clip"],
    ["U", "Toggle sure / unsure on the selection"], ["Del", "Delete selection"], ["Tab / Shift+Tab", "Next / previous label"],
    ["Ctrl+Z / Ctrl+Shift+Z", "Undo / redo"], ["C", "Comment at playhead"], ["V", "Cycle video layout"], ["I", "Swap main camera"],
    ["Esc", "Cancel open segment / deselect"], ["H or ?", "This help"],
  ];
  const keys = (["events", "segments", "flags"] as const).flatMap((g) => (schema[g] ?? []).filter((l) => l.hotkey).map((l) => [l.hotkey!.toUpperCase(), `${l.name} (${g.slice(0, -1)})`] as [string, string]));
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      <div className="help-grid">{rows.map(([k, v]) => <div key={k}><span className="muted">{v}</span><kbd>{k}</kbd></div>)}</div>
      <h4>Label hotkeys</h4>
      <div className="help-grid">{keys.map(([k, v]) => <div key={k + v}><span className="muted">{v}</span><kbd>{k}</kbd></div>)}</div>
      <div className="faint small">Shortcuts are ignored while typing in a text field. Wheel over the timeline to zoom, Shift+wheel to pan, drag labels to move them.</div>
    </Modal>
  );
}
