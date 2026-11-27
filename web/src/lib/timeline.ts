// Recording-timeline math. Pure functions (unit-tested in timeline.test.ts).
//
// The recording timeline is in seconds with 0 = recording start (trip start for trips, first clip for
// video sessions). Clips are islands on it at `offset_s` (can be negative: a clip may start a little
// before the trip). Gaps between clips have no video.

export interface ClipLike {
  id: string;
  offset_s: number | null;
  duration_s: number | null;
}

export interface Island {
  id: string;
  index: number;
  start: number;
  end: number;
}

export interface Span {
  start: number;
  end: number;
}

/** Place clips on the timeline. Clips without an offset are laid end-to-end after the previous one. */
export function islands(clips: ClipLike[]): Island[] {
  const out: Island[] = [];
  let cursor = 0;
  clips.forEach((c) => {
    const dur = Math.max(0, c.duration_s ?? 0);
    const start = c.offset_s ?? cursor;
    out.push({ id: c.id, index: 0, start, end: start + dur });
    cursor = start + dur;
  });
  out.sort((a, b) => a.start - b.start || a.end - b.end);
  out.forEach((x, i) => (x.index = i));
  return out;
}

export function recordingSpan(clips: Island[], durationS: number | null | undefined): Span {
  const start = Math.min(0, ...clips.map((c) => c.start));
  const end = Math.max(durationS ?? 0, ...clips.map((c) => c.end), start + 1);
  return { start, end };
}

/** Island containing t (start inclusive, end exclusive). Overlaps resolve to the later-starting clip. */
export function islandAt(clips: Island[], t: number): Island | null {
  let hit: Island | null = null;
  for (const c of clips) {
    if (c.start <= t && t < c.end) hit = c;
    if (c.start > t) break;
  }
  return hit;
}

/** First island starting strictly after t. */
export function nextIsland(clips: Island[], t: number): Island | null {
  return clips.find((c) => c.start > t + 1e-6) ?? null;
}

/** Last island starting strictly before t, excluding the one containing t. */
export function prevIsland(clips: Island[], t: number): Island | null {
  const cur = islandAt(clips, t);
  const before = clips.filter((c) => c.start < t - 1e-6 && c !== cur);
  return before.length ? before[before.length - 1] : null;
}

/** Where playback should land for a requested time: inside a clip, or at the start of the next one. */
export function resolvePlayable(clips: Island[], t: number): { island: Island; local: number } | null {
  const at = islandAt(clips, t);
  if (at) return { island: at, local: t - at.start };
  const nx = nextIsland(clips, t);
  return nx ? { island: nx, local: 0 } : null;
}

export function gaps(clips: Island[], span: Span): Span[] {
  const out: Span[] = [];
  let cursor = span.start;
  for (const c of clips) {
    if (c.start > cursor + 1e-6) out.push({ start: cursor, end: c.start });
    cursor = Math.max(cursor, c.end);
  }
  if (span.end > cursor + 1e-6) out.push({ start: cursor, end: span.end });
  return out;
}

/** Clip reference for an annotation made at recording time t. */
export function clipRef(clips: Island[], t: number): { clip_id: string | null; clip_t_s: number | null } {
  const at = islandAt(clips, t);
  return at ? { clip_id: at.id, clip_t_s: round3(t - at.start) } : { clip_id: null, clip_t_s: null };
}

export function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** View window helpers for the zoomable timeline. */
export function zoomView(view: Span, span: Span, factor: number, anchor: number, minWidth = 2): Span {
  const width = clamp((view.end - view.start) * factor, minWidth, span.end - span.start);
  const ratio = (anchor - view.start) / (view.end - view.start || 1);
  let start = anchor - ratio * width;
  start = clamp(start, span.start, span.end - width);
  return { start, end: start + width };
}

export function panView(view: Span, span: Span, delta: number): Span {
  const width = view.end - view.start;
  const start = clamp(view.start + delta, span.start, span.end - width);
  return { start, end: start + width };
}

/** Keep t visible: scroll the view when t leaves it (page-style). */
export function follow(view: Span, span: Span, t: number): Span {
  const width = view.end - view.start;
  if (t >= view.start && t <= view.end) return view;
  const start = clamp(t - width * 0.1, span.start, span.end - width);
  return { start, end: start + width };
}

export function niceTick(secondsPerPx: number, minPx = 70): number {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => s / secondsPerPx >= minPx) ?? 7200;
}
