import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Annotation, AnnotationPatch, Comment, LabelDef, SchemaDefinition } from "../api/types";
import { fmtTime } from "../lib/format";
import { clamp, follow, gaps, niceTick, panView, round3, zoomView, type Island, type Span } from "../lib/timeline";

const HEAD_W = 150;

export interface Peer { id: string; name: string; color: string; t: number | null }

interface Drag {
  id: string;
  mode: "event" | "move" | "left" | "right";
  x0: number;
  t0: number;
  e0: number | null;
  t: number;
  e: number | null;
  moved: boolean;
}

interface Props {
  span: Span;
  islands: Island[];
  currentIslandId: string | null;
  t: number;
  playing: boolean;
  schema: SchemaDefinition;
  annotations: Annotation[];
  selectedId: string | null;
  openSegment: { label: string; start: number } | null;
  comments: Comment[];
  peers: Peer[];
  flaggedClips: Set<string>;
  editable: boolean;
  onSeek(t: number): void;
  onSelect(id: string | null): void;
  onEdit(id: string, patch: AnnotationPatch): void;
}

export function labelIndex(schema: SchemaDefinition): Map<string, LabelDef & { group: "events" | "segments" | "flags" }> {
  const m = new Map<string, LabelDef & { group: "events" | "segments" | "flags" }>();
  (["events", "segments", "flags"] as const).forEach((g) => (schema[g] ?? []).forEach((l) => m.set(`${g}:${l.key}`, { ...l, group: g })));
  return m;
}

export function groupOf(kind: string): "events" | "segments" | "flags" {
  return kind === "event" ? "events" : kind === "segment" ? "segments" : "flags";
}

/** Default view: the part of the recording that has video, padded (trips can be much longer than their clips). */
export function videoView(islands: Island[], span: Span): Span {
  if (!islands.length) return span;
  const s = Math.min(...islands.map((i) => i.start));
  const e = Math.max(...islands.map((i) => i.end));
  const pad = Math.max(5, (e - s) * 0.05);
  let start = Math.max(span.start, s - pad);
  let end = Math.min(span.end, e + pad);
  if (end - start < 30) { const c = (start + end) / 2; start = Math.max(span.start, c - 15); end = Math.min(span.end, start + 30); }
  return { start, end };
}

export function Timeline(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [view, setView] = useState<Span>(() => videoView(p.islands, p.span));
  const [drag, setDrag] = useState<Drag | null>(null);
  const scrub = useRef(false);
  const labels = useMemo(() => labelIndex(p.schema), [p.schema]);

  useEffect(() => { setView(videoView(p.islands, p.span)); }, [p.span.start, p.span.end, p.islands]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(100, el.clientWidth - HEAD_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // keep the playhead visible while playing
  useEffect(() => {
    if (p.playing || !drag) setView((v) => follow(v, p.span, p.t));
  }, [p.t, p.playing, p.span, drag]);

  const pxPerS = width / Math.max(1e-6, view.end - view.start);
  const x = useCallback((t: number) => (t - view.start) * pxPerS, [view.start, pxPerS]);
  const tAt = useCallback((clientX: number) => {
    const el = wrap.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return clamp(view.start + (clientX - r.left - HEAD_W) / pxPerS, p.span.start, p.span.end);
  }, [view.start, pxPerS, p.span]);

  // wheel: zoom around the cursor; shift/horizontal: pan
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = (e.shiftKey ? e.deltaY : e.deltaX) / pxPerS;
        setView((v) => panView(v, p.span, d));
      } else {
        const anchor = tAt(e.clientX);
        setView((v) => zoomView(v, p.span, e.deltaY > 0 ? 1.2 : 1 / 1.2, anchor));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pxPerS, p.span, tAt]);

  // global pointer handling for drags and scrubbing
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const cb = useRef(p);
  cb.current = p;
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (scrub.current) { cb.current.onSeek(tAt(e.clientX)); return; }
      const d = dragRef.current;
      if (!d) return;
      const dt = (e.clientX - d.x0) / pxPerS;
      const moved = d.moved || Math.abs(e.clientX - d.x0) > 2;
      let next: Drag;
      if (d.mode === "event") next = { ...d, t: d.t0 + dt, moved };
      else if (d.mode === "move") next = { ...d, t: d.t0 + dt, e: (d.e0 ?? d.t0) + dt, moved };
      else if (d.mode === "left") next = { ...d, t: Math.min(d.t0 + dt, (d.e0 ?? d.t0) - 0.1), moved };
      else next = { ...d, e: Math.max((d.e0 ?? d.t0) + dt, d.t0 + 0.1), moved };
      dragRef.current = next;
      setDrag(next);
    };
    const up = () => {
      scrub.current = false;
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      setDrag(null);
      if (d.moved) {
        const patch: AnnotationPatch = { t_start_s: round3(d.t) };
        if (d.e !== null) patch.t_end_s = round3(d.e);
        cb.current.onEdit(d.id, patch);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [pxPerS, tAt]);

  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    scrub.current = true;
    p.onSeek(tAt(e.clientX));
  };

  const startDrag = (e: React.PointerEvent, a: Annotation, mode: Drag["mode"]) => {
    e.stopPropagation();
    p.onSelect(a.id);
    if (!p.editable || e.button !== 0) return;
    setDrag({ id: a.id, mode, x0: e.clientX, t0: a.t_start_s, e0: a.t_end_s, t: a.t_start_s, e: a.t_end_s, moved: false });
  };

  // lanes: one per label that is used (plus the open segment), in schema order
  const lanes = useMemo(() => {
    const used = new Set(p.annotations.map((a) => `${groupOf(a.kind)}:${a.label}`));
    if (p.openSegment) used.add(`segments:${p.openSegment.label}`);
    return [...labels.entries()].filter(([k]) => used.has(k)).map(([k, l]) => ({ key: k, def: l }));
  }, [labels, p.annotations, p.openSegment]);

  const islandById = useMemo(() => new Map(p.islands.map((i) => [i.id, i])), [p.islands]);
  const tick = niceTick(1 / pxPerS);
  const ticks: number[] = [];
  for (let s = Math.ceil(view.start / tick) * tick; s <= view.end; s += tick) ticks.push(s);
  const gapList = gaps(p.islands, p.span).filter((g) => g.end > view.start && g.start < view.end);
  const vis = (s: number, e: number) => e >= view.start && s <= view.end;
  const phX = x(p.t);

  const shown = (a: Annotation) => (drag && drag.id === a.id ? { s: drag.t, e: drag.e } : { s: a.t_start_s, e: a.t_end_s });
  const playhead = phX >= 0 && phX <= width ? <div className="tl-playhead" style={{ left: phX }} /> : null;
  const peerLines = p.peers.filter((q) => q.t !== null).map((q) => {
    const px = x(q.t!);
    return px >= 0 && px <= width ? <div key={q.id} className="tl-peer" style={{ left: px, background: q.color }} title={q.name} /> : null;
  });

  return (
    <div className="timeline" ref={wrap}>
      <div className="tl-scroll">
        <div className="tl-row ruler">
          <div className="tl-head">Time</div>
          <div className="tl-lane" onPointerDown={startScrub}>
            {ticks.map((s) => <div key={s} className="tl-tick" style={{ left: x(s) }}>{fmtTime(s, tick < 1)}</div>)}
            {p.comments.filter((c) => c.t_s !== null && vis(c.t_s, c.t_s)).map((c) => (
              <div key={c.id} className="tl-comment" style={{ left: x(c.t_s!), opacity: c.resolved ? 0.35 : 1 }} title={`${c.author}: ${c.body}`}
                onPointerDown={(e) => { e.stopPropagation(); p.onSeek(c.t_s!); }} />
            ))}
            {playhead}{peerLines}
          </div>
        </div>
        <div className="tl-row clips">
          <div className="tl-head">Clips · {p.islands.length}</div>
          <div className="tl-lane" onPointerDown={startScrub}>
            {gapList.map((g, i) => <div key={i} className="tl-gap" style={{ left: x(g.start), width: (g.end - g.start) * pxPerS }} title="No video" />)}
            {p.islands.filter((i) => vis(i.start, i.end)).map((i) => (
              <div key={i.id} className={`tl-island ${i.id === p.currentIslandId ? "current" : ""} ${p.flaggedClips.has(i.id) ? "flagged" : ""}`}
                style={{ left: x(i.start), width: Math.max(2, (i.end - i.start) * pxPerS) }}
                title={`Clip ${i.index + 1}: ${fmtTime(i.start)} – ${fmtTime(i.end)}`}
                onPointerDown={(e) => { e.stopPropagation(); scrub.current = true; p.onSeek(tAt(e.clientX)); }}>
                {(i.end - i.start) * pxPerS > 40 ? i.index + 1 : ""}
              </div>
            ))}
            {playhead}{peerLines}
          </div>
        </div>
        {lanes.length === 0 && (
          <div className="tl-row" style={{ height: 30 }}>
            <div className="tl-head faint">Labels</div>
            <div className="tl-lane faint small" style={{ display: "flex", alignItems: "center", paddingLeft: 10 }} onPointerDown={startScrub}>
              No labels yet — press a label's hotkey to add one at the playhead.{playhead}
            </div>
          </div>
        )}
        {lanes.map(({ key, def }) => {
          const color = def.color ?? "#8b949e";
          const kind = def.group === "events" ? "event" : def.group === "segments" ? "segment" : "flag";
          const items = p.annotations.filter((a) => a.kind === kind && a.label === def.key);
          return (
            <div key={key} className="tl-row">
              <div className="tl-head" title={def.description || def.name}>
                <span className="swatch" style={{ background: color }} />
                <span className="ellipsis grow">{def.name}</span>
                <span className="faint">{items.length}</span>
              </div>
              <div className="tl-lane" onPointerDown={startScrub}>
                {items.map((a) => {
                  const { s, e } = shown(a);
                  const sel = a.id === p.selectedId ? " tl-sel" : "";
                  const unsure = a.certainty === "unsure" ? " unsure" : "";
                  if (a.kind === "event") {
                    if (!vis(s, s)) return null;
                    return <div key={a.id} className={`tl-event${sel}${unsure}`} style={{ left: x(s), background: color }}
                      title={`${def.name} @ ${fmtTime(s)}${a.certainty === "unsure" ? " (unsure)" : ""}`}
                      onPointerDown={(ev) => startDrag(ev, a, "event")} />;
                  }
                  if (a.kind === "flag") {
                    const isl = a.clip_id ? islandById.get(a.clip_id) : undefined;
                    const fs = isl?.start ?? s;
                    const fe = isl?.end ?? s + 1;
                    if (!vis(fs, fe)) return null;
                    return <div key={a.id} className={`tl-seg${sel}${unsure}`} style={{ left: x(fs), width: Math.max(3, (fe - fs) * pxPerS), background: color, cursor: "pointer" }}
                      title={`${def.name} (clip flag)`} onPointerDown={(ev) => { ev.stopPropagation(); p.onSelect(a.id); }} />;
                  }
                  const end = e ?? s;
                  if (!vis(s, end)) return null;
                  return (
                    <div key={a.id} className={`tl-seg${sel}${unsure}`} style={{ left: x(s), width: Math.max(3, (end - s) * pxPerS), background: color }}
                      title={`${def.name} ${fmtTime(s)} – ${fmtTime(end)}`} onPointerDown={(ev) => startDrag(ev, a, "move")}>
                      {p.editable && <><span className="h l" onPointerDown={(ev) => startDrag(ev, a, "left")} />
                        <span className="h r" onPointerDown={(ev) => startDrag(ev, a, "right")} /></>}
                    </div>
                  );
                })}
                {p.openSegment && p.openSegment.label === def.key && def.group === "segments" && (
                  <div className="tl-seg open" style={{ left: x(Math.min(p.openSegment.start, p.t)), width: Math.max(3, Math.abs(p.t - p.openSegment.start) * pxPerS), background: color }} />
                )}
                {playhead}{peerLines}
              </div>
            </div>
          );
        })}
      </div>
      <div className="tl-foot">
        <button className="ghost sm" onClick={() => setView((v) => zoomView(v, p.span, 1 / 1.5, p.t))} title="Zoom in (wheel)">＋</button>
        <button className="ghost sm" onClick={() => setView((v) => zoomView(v, p.span, 1.5, p.t))} title="Zoom out (wheel)">－</button>
        <button className="ghost sm" onClick={() => setView(videoView(p.islands, p.span))} title="Fit to the part with video">Video</button>
        <button className="ghost sm" onClick={() => setView(p.span)} title="Fit whole recording">All</button>
        <span className="mono">{fmtTime(view.end - view.start, false)} visible</span>
        <div className="tl-mini" onPointerDown={(e) => {
          const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
          const t = p.span.start + ((e.clientX - r.left) / r.width) * (p.span.end - p.span.start);
          const w = view.end - view.start;
          setView(panView({ start: t - w / 2, end: t + w / 2 }, p.span, 0));
        }}>
          <div className="win" style={{
            left: `${(100 * (view.start - p.span.start)) / (p.span.end - p.span.start)}%`,
            width: `${(100 * (view.end - view.start)) / (p.span.end - p.span.start)}%`,
          }} />
          <div className="ph" style={{ left: `${(100 * (p.t - p.span.start)) / (p.span.end - p.span.start)}%` }} />
        </div>
        <span className="faint">wheel: zoom · shift+wheel: pan · drag labels to edit</span>
      </div>
    </div>
  );
}
