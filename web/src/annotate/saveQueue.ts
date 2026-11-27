// Offline-tolerant, ordered autosave queue for annotation changes.
//
// * Creates carry a client-generated id, so a replay after a lost response is idempotent on the server.
// * Updates are sent with the *current* rev known at send time (so offline create -> update works).
// * Consecutive updates to the same annotation are coalesced (dragging produces one PATCH).
// * Network failures / 5xx keep the op and retry with backoff; the queue survives reloads (localStorage).
// * 409 on update -> conflict callback with the server's current copy; 4xx -> error callback; op dropped.

import { ApiError, NetworkError } from "../api/client";
import type { Annotation, AnnotationCreate, AnnotationPatch } from "../api/types";

export type Op =
  | { kind: "create"; id: string; body: AnnotationCreate }
  | { kind: "update"; id: string; patch: AnnotationPatch }
  | { kind: "delete"; id: string }
  | { kind: "restore"; id: string };

export interface Executor {
  create(body: AnnotationCreate): Promise<Annotation>;
  update(id: string, rev: number, patch: AnnotationPatch): Promise<Annotation>;
  remove(id: string): Promise<Annotation>;
  restore(id: string): Promise<Annotation>;
}

export type QueueStatus = { state: "saved" | "saving" | "offline" | "error"; pending: number; message?: string };

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface QueueHooks {
  getRev(id: string): number | undefined;
  onSaved(a: Annotation): void;
  onConflict(id: string, current: Annotation | null): void;
  onError(op: Op, message: string): void;
  onStatus(s: QueueStatus): void;
}

export class SaveQueue {
  private ops: Op[] = [];
  private running = false;
  private inFlight: Op | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 1000;
  private key: string;

  constructor(taskId: string, private exec: Executor, private hooks: QueueHooks, private kv: KV | null,
    private schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = (fn, ms) => setTimeout(fn, ms)) {
    this.key = `oda.queue.${taskId}`;
    if (kv) {
      try {
        const saved = JSON.parse(kv.getItem(this.key) ?? "[]") as Op[];
        if (Array.isArray(saved)) this.ops = saved;
      } catch {
        this.ops = [];
      }
    }
  }

  get pending(): number {
    return this.ops.length + (this.inFlight ? 1 : 0);
  }

  pendingOps(): readonly Op[] {
    return this.ops;
  }

  enqueue(op: Op): void {
    const last = this.ops.length ? this.ops[this.ops.length - 1] : null;
    if (op.kind === "update" && last && last.id === op.id) {
      if (last.kind === "update") {
        last.patch = { ...last.patch, ...op.patch };
        return this.changed();
      }
      if (last.kind === "create") {
        last.body = { ...last.body, ...stripNullish(op.patch) } as AnnotationCreate;
        return this.changed();
      }
    }
    if (op.kind === "delete") {
      const i = this.ops.findIndex((o) => o.kind === "create" && o.id === op.id);
      if (i >= 0) {
        // never reached the server: drop the create and everything after it for this id
        this.ops = this.ops.filter((o, j) => !(o.id === op.id && j >= i));
        return this.changed();
      }
    }
    this.ops.push(op);
    this.changed();
  }

  /** Resolve once everything currently queued has been attempted. */
  async flush(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.ops.length) {
        const op = this.ops.shift()!;
        this.inFlight = op;
        this.persist();
        this.emit({ state: "saving", pending: this.pending });
        try {
          const res = await this.run(op);
          this.hooks.onSaved(res);
          this.backoff = 1000;
        } catch (e) {
          if (isTransient(e)) {
            this.ops.unshift(op);
            this.inFlight = null;
            this.persist();
            this.emit({ state: "offline", pending: this.pending, message: e instanceof Error ? e.message : "" });
            this.scheduleRetry();
            return;
          }
          if (e instanceof ApiError && e.status === 409 && op.kind === "update") {
            const cur = (e.detail as { current?: Annotation } | null)?.current ?? null;
            this.hooks.onConflict(op.id, cur);
          } else if (e instanceof ApiError && e.status === 404 && op.kind !== "create") {
            this.hooks.onError(op, "annotation no longer exists");
          } else {
            this.hooks.onError(op, e instanceof Error ? e.message : String(e));
          }
        } finally {
          this.inFlight = null;
        }
      }
      this.persist();
      this.emit({ state: "saved", pending: 0 });
    } finally {
      this.running = false;
    }
  }

  retryNow(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    void this.flush();
  }

  dispose(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  private async run(op: Op): Promise<Annotation> {
    switch (op.kind) {
      case "create":
        return this.exec.create({ ...op.body, id: op.id });
      case "update": {
        const rev = this.hooks.getRev(op.id) ?? 1;
        return this.exec.update(op.id, rev, op.patch);
      }
      case "delete":
        return this.exec.remove(op.id);
      case "restore":
        return this.exec.restore(op.id);
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    const wait = this.backoff;
    this.backoff = Math.min(30_000, this.backoff * 2);
    this.retryTimer = this.schedule(() => {
      this.retryTimer = null;
      void this.flush();
    }, wait);
  }

  private changed(): void {
    this.persist();
    this.emit({ state: this.running ? "saving" : "saving", pending: this.pending });
    void this.flush();
  }

  private persist(): void {
    if (!this.kv) return;
    const all = this.inFlight ? [this.inFlight, ...this.ops] : this.ops;
    if (all.length) this.kv.setItem(this.key, JSON.stringify(all));
    else this.kv.removeItem(this.key);
  }

  private emit(s: QueueStatus): void {
    this.hooks.onStatus(s);
  }
}

function stripNullish<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

export function isTransient(e: unknown): boolean {
  return e instanceof NetworkError || (e instanceof ApiError && (e.status >= 500 || e.status === 0));
}
