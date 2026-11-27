import { describe, expect, it, vi } from "vitest";

import { ApiError, NetworkError } from "../api/client";
import type { Annotation, AnnotationCreate, AnnotationPatch } from "../api/types";
import { SaveQueue, type Executor, type QueueStatus } from "../annotate/saveQueue";
import { clockOffset, correction, expectedPosition } from "./drift";
import {
  clipRef, gaps, islandAt, islands, nextIsland, prevIsland, recordingSpan, resolvePlayable, zoomView,
} from "./timeline";
import { UndoStack } from "./undo";
import { videoView } from "../annotate/Timeline";

const clips = islands([
  { id: "a", offset_s: -3, duration_s: 10 },   // -3 .. 7
  { id: "b", offset_s: 20, duration_s: 10 },   // 20 .. 30
  { id: "c", offset_s: 30, duration_s: 5 },    // 30 .. 35 (back to back)
]);

describe("timeline math", () => {
  it("places islands and computes the span including negative offsets", () => {
    expect(clips.map((c) => [c.id, c.start, c.end])).toEqual([["a", -3, 7], ["b", 20, 30], ["c", 30, 35]]);
    expect(recordingSpan(clips, 60)).toEqual({ start: -3, end: 60 });
    expect(recordingSpan(clips, null)).toEqual({ start: -3, end: 35 });
  });

  it("finds the clip under t, with start inclusive and end exclusive", () => {
    expect(islandAt(clips, -3)?.id).toBe("a");
    expect(islandAt(clips, 6.99)?.id).toBe("a");
    expect(islandAt(clips, 7)).toBeNull();
    expect(islandAt(clips, 30)?.id).toBe("c");
    expect(islandAt(clips, 12)).toBeNull();
  });

  it("jumps over gaps to the next clip", () => {
    expect(resolvePlayable(clips, 12)).toEqual({ island: clips[1], local: 0 });
    expect(resolvePlayable(clips, 22)?.local).toBe(2);
    expect(resolvePlayable(clips, 40)).toBeNull();
    expect(nextIsland(clips, 25)?.id).toBe("c");
    expect(prevIsland(clips, 25)?.id).toBe("a");
  });

  it("lists gaps", () => {
    expect(gaps(clips, { start: -3, end: 60 })).toEqual([{ start: 7, end: 20 }, { start: 35, end: 60 }]);
  });

  it("references the clip for annotations", () => {
    expect(clipRef(clips, 0)).toEqual({ clip_id: "a", clip_t_s: 3 });
    expect(clipRef(clips, 15)).toEqual({ clip_id: null, clip_t_s: null });
  });

  it("lays out clips without offsets end to end", () => {
    const x = islands([{ id: "x", offset_s: null, duration_s: 5 }, { id: "y", offset_s: null, duration_s: 4 }]);
    expect(x.map((c) => [c.start, c.end])).toEqual([[0, 5], [5, 9]]);
  });

  it("zooms around an anchor and stays inside the span", () => {
    const v = zoomView({ start: 0, end: 100 }, { start: 0, end: 100 }, 0.5, 50);
    expect(v).toEqual({ start: 25, end: 75 });
    const edge = zoomView({ start: 0, end: 10 }, { start: 0, end: 100 }, 2, 0);
    expect(edge.start).toBe(0);
  });
});

describe("timeline default view", () => {
  it("frames the clips, not the whole (much longer) trip", () => {
    const v = videoView(islands([{ id: "a", offset_s: 5, duration_s: 4 }, { id: "b", offset_s: 35, duration_s: 4 }]), { start: 0, end: 900 });
    expect(v.start).toBe(0);
    expect(v.end).toBeCloseTo(44, 5);
    expect(videoView([], { start: 0, end: 10 })).toEqual({ start: 0, end: 10 });
  });
});

describe("drift correction", () => {
  it("extrapolates the room clock", () => {
    expect(expectedPosition({ playing: true, t: 10, rate: 2, at: 1000 }, 2000)).toBe(12);
    expect(expectedPosition({ playing: false, t: 10, rate: 2, at: 1000 }, 9000)).toBe(10);
  });

  it("ignores small drift, nudges medium drift, seeks large drift", () => {
    expect(correction(10.1, 10, 1, true)).toEqual({ action: "none", rate: 1 });
    expect(correction(10.3, 10, 1, true)).toEqual({ action: "nudge", rate: 0.95 });
    expect(correction(9.7, 10, 1, true)).toEqual({ action: "nudge", rate: 1.05 });
    expect(correction(12, 10, 1, true)).toEqual({ action: "seek", t: 10, rate: 1 });
    expect(correction(10.2, 10, 1, false).action).toBe("seek");
  });

  it("estimates clock offset with the median", () => {
    // client sent at c, received at r; server stamped s. True offset 500 ms; one outlier.
    const s = [{ c: 0, s: 510, r: 20 }, { c: 100, s: 615, r: 130 }, { c: 200, s: 2000, r: 260 }];
    expect(clockOffset(s)).toBe(500);
  });
});

describe("undo stack", () => {
  it("undoes and redoes in order and clears redo on push", async () => {
    const log: string[] = [];
    const u = new UndoStack();
    u.push({ label: "a", undo: () => void log.push("undo a"), redo: () => void log.push("redo a") });
    u.push({ label: "b", undo: () => void log.push("undo b"), redo: () => void log.push("redo b") });
    expect(await u.undo()).toBe("b");
    expect(await u.undo()).toBe("a");
    expect(await u.undo()).toBeNull();
    expect(await u.redo()).toBe("a");
    u.push({ label: "c", undo: () => void 0, redo: () => void 0 });
    expect(u.canRedo).toBe(false);
    expect(log).toEqual(["undo b", "undo a", "redo a"]);
  });

  it("keeps the command when undo fails", async () => {
    const u = new UndoStack();
    u.push({ label: "x", undo: () => Promise.reject(new Error("boom")), redo: () => void 0 });
    await expect(u.undo()).rejects.toThrow("boom");
    expect(u.peekUndo()).toBe("x");
  });
});

function ann(id: string, rev: number, extra: Partial<Annotation> = {}): Annotation {
  return {
    id, task_id: "t", author: "me", schema_version: 1, kind: "event", label: "stop_sign", camera: "road",
    t_start_s: 1, t_end_s: null, clip_id: null, clip_t_s: null, certainty: "sure", attributes: {}, note: "",
    rev, created_at: null, updated_at: null, deleted_at: null, ...extra,
  };
}

describe("save queue", () => {
  function setup(exec: Executor) {
    const revs = new Map<string, number>();
    const statuses: QueueStatus[] = [];
    const conflicts: string[] = [];
    const store = new Map<string, string>();
    const kv = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k) };
    const timers: (() => void)[] = [];
    const q = new SaveQueue("t", exec, {
      getRev: (id) => revs.get(id),
      onSaved: (a) => void revs.set(a.id, a.rev),
      onConflict: (id) => void conflicts.push(id),
      onError: () => void 0,
      onStatus: (s) => void statuses.push(s),
    }, kv, (fn) => { timers.push(fn); return 0 as unknown as ReturnType<typeof setTimeout>; });
    return { q, revs, statuses, conflicts, store, timers };
  }

  it("coalesces updates and sends the latest rev", async () => {
    const calls: [string, number, AnnotationPatch][] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const exec: Executor = {
      create: async (b: AnnotationCreate) => { await gate; return ann(b.id!, 1); },
      update: async (id, rev, p) => { calls.push([id, rev, p]); return ann(id, rev + 1); },
      remove: async (id) => ann(id, 2),
      restore: async (id) => ann(id, 3),
    };
    const { q } = setup(exec);
    q.enqueue({ kind: "create", id: "n1", body: { kind: "event", label: "stop_sign", t_start_s: 1 } });
    q.enqueue({ kind: "update", id: "n1", patch: { t_start_s: 2 } });
    q.enqueue({ kind: "update", id: "n1", patch: { note: "x" } });
    release();
    await q.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([["n1", 1, { t_start_s: 2, note: "x" }]]);
  });

  it("keeps ops when offline, persists them, and retries", async () => {
    let online = false;
    const exec: Executor = {
      create: async (b) => { if (!online) throw new NetworkError("down"); return ann(b.id!, 1); },
      update: async (id, rev) => ann(id, rev + 1),
      remove: async (id) => ann(id, 2),
      restore: async (id) => ann(id, 3),
    };
    const { q, statuses, store, timers } = setup(exec);
    q.enqueue({ kind: "create", id: "n1", body: { kind: "event", label: "stop_sign", t_start_s: 1 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(statuses.at(-1)?.state).toBe("offline");
    expect(JSON.parse(store.get("oda.queue.t")!)).toHaveLength(1);
    online = true;
    timers.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(statuses.at(-1)).toEqual({ state: "saved", pending: 0 });
    expect(store.has("oda.queue.t")).toBe(false);
  });

  it("drops a delete of a never-sent create and reports 409 conflicts", async () => {
    const exec: Executor = {
      create: vi.fn(async (b: AnnotationCreate) => ann(b.id!, 1)),
      update: async () => { throw new ApiError(409, { message: "changed", current: ann("s1", 5) }); },
      remove: vi.fn(async (id: string) => ann(id, 2)),
      restore: async (id) => ann(id, 3),
    };
    const { q, conflicts } = setup(exec);
    // queue both before any flush runs by using a fresh queue whose first op is blocked
    q["ops"].push({ kind: "create", id: "n2", body: { kind: "event", label: "x", t_start_s: 0 } });
    q.enqueue({ kind: "delete", id: "n2" });
    await q.flush();
    expect(exec.create).not.toHaveBeenCalled();
    expect(exec.remove).not.toHaveBeenCalled();
    q.enqueue({ kind: "update", id: "s1", patch: { note: "y" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(conflicts).toEqual(["s1"]);
  });
});
