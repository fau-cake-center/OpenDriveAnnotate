import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../api/client";
import type { Annotation, AnnotationCreate, AnnotationPatch } from "../api/types";
import { uuid } from "../lib/format";
import { UndoStack } from "../lib/undo";
import { SaveQueue, type QueueStatus } from "./saveQueue";

export interface AnnotationStore {
  list: Annotation[];
  byId: Map<string, Annotation>;
  status: QueueStatus;
  canUndo: boolean;
  canRedo: boolean;
  create(body: AnnotationCreate, author: string): Annotation;
  update(id: string, patch: AnnotationPatch): void;
  remove(id: string): void;
  restore(id: string): void;
  undo(): Promise<string | null>;
  redo(): Promise<string | null>;
  applyRemote(a: Annotation): void;
  retry(): void;
  reload(): Promise<void>;
}

const PATCH_KEYS: (keyof AnnotationPatch)[] = [
  "label", "camera", "t_start_s", "t_end_s", "clip_id", "clip_t_s", "certainty", "attributes", "note",
];

export function useAnnotations(taskId: string, initial: Annotation[], schemaVersion: number,
  notify: { error(msg: string): void; info(msg: string): void }): AnnotationStore {
  const [map, setMap] = useState<Map<string, Annotation>>(() => new Map(initial.map((a) => [a.id, a])));
  const [status, setStatus] = useState<QueueStatus>({ state: "saved", pending: 0 });
  const [, bump] = useState(0);
  const revs = useRef(new Map<string, number>(initial.map((a) => [a.id, a.rev])));
  const known = useRef(new Set<string>(initial.map((a) => a.id))); // exists on the server
  const created = useRef(new Map<string, AnnotationCreate>());
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const put = useCallback((a: Annotation) => setMap((m) => new Map(m).set(a.id, a)), []);
  const drop = useCallback((id: string) => setMap((m) => { const n = new Map(m); n.delete(id); return n; }), []);

  const queueRef = useRef<SaveQueue | null>(null);
  const undoRef = useRef<UndoStack>(new UndoStack(200, () => bump((x) => x + 1)));

  const reload = useCallback(async () => {
    const fresh = await api.annotations(taskId);
    fresh.forEach((a) => { revs.current.set(a.id, a.rev); known.current.add(a.id); });
    setMap(new Map(fresh.map((a) => [a.id, a])));
  }, [taskId]);

  if (queueRef.current === null) {
    queueRef.current = new SaveQueue(taskId, {
      create: (b) => api.createAnnotation(taskId, b),
      update: (id, rev, p) => api.patchAnnotation(id, rev, p),
      remove: (id) => api.deleteAnnotation(id),
      restore: (id) => api.restoreAnnotation(id),
    }, {
      getRev: (id) => revs.current.get(id),
      onSaved: (a) => {
        revs.current.set(a.id, a.rev);
        known.current.add(a.id);
        const stillPending = queueRef.current?.pendingOps().some((o) => o.id === a.id);
        if (stillPending) return; // keep the optimistic copy; a later op will settle it
        if (a.deleted_at) drop(a.id);
        else put(a);
      },
      onConflict: (id, current) => {
        notifyRef.current.info("Someone else changed this label; showing their latest version.");
        if (current) {
          revs.current.set(id, current.rev);
          if (current.deleted_at) drop(id); else put(current);
        } else void reload();
      },
      onError: (op, msg) => {
        notifyRef.current.error(`Could not save (${op.kind}): ${msg}`);
        void reload();
      },
      onStatus: setStatus,
    }, localStorage);
  }

  useEffect(() => {
    const q = queueRef.current!;
    if (q.pending) q.retryNow(); // replay anything left from an earlier session
    const online = () => q.retryNow();
    window.addEventListener("online", online);
    return () => { window.removeEventListener("online", online); q.dispose(); };
  }, []);

  const rawCreate = useCallback((id: string, body: AnnotationCreate, author: string): Annotation => {
    const now = new Date().toISOString();
    const a: Annotation = {
      id, task_id: taskId, author, schema_version: schemaVersion, kind: body.kind, label: body.label,
      camera: body.camera ?? "both", t_start_s: body.t_start_s, t_end_s: body.t_end_s ?? null,
      clip_id: body.clip_id ?? null, clip_t_s: body.clip_t_s ?? null, certainty: body.certainty ?? "sure",
      attributes: body.attributes ?? {}, note: body.note ?? "", rev: 0, created_at: now, updated_at: now, deleted_at: null,
    };
    created.current.set(id, body);
    put(a);
    queueRef.current!.enqueue({ kind: "create", id, body: { ...body, id } });
    return a;
  }, [taskId, schemaVersion, put]);

  const rawUpdate = useCallback((id: string, patch: AnnotationPatch) => {
    setMap((m) => {
      const cur = m.get(id);
      if (!cur) return m;
      return new Map(m).set(id, { ...cur, ...patch } as Annotation);
    });
    queueRef.current!.enqueue({ kind: "update", id, patch });
  }, []);

  const rawRemove = useCallback((id: string) => {
    drop(id);
    queueRef.current!.enqueue({ kind: "delete", id });
  }, [drop]);

  const rawRestore = useCallback((id: string, snapshot: Annotation | undefined, author: string) => {
    if (known.current.has(id)) {
      if (snapshot) put(snapshot);
      queueRef.current!.enqueue({ kind: "restore", id });
    } else {
      const body = created.current.get(id);
      if (body) rawCreate(id, body, author);
    }
  }, [put, rawCreate]);

  const mapRef = useRef(map);
  mapRef.current = map;

  const create = useCallback((body: AnnotationCreate, author: string) => {
    const id = body.id ?? uuid();
    const a = rawCreate(id, body, author);
    undoRef.current.push({
      label: `add ${body.label}`,
      undo: () => rawRemove(id),
      redo: () => rawRestore(id, a, author),
    });
    return a;
  }, [rawCreate, rawRemove, rawRestore]);

  const update = useCallback((id: string, patch: AnnotationPatch) => {
    const cur = mapRef.current.get(id);
    if (!cur) return;
    const before: AnnotationPatch = {};
    for (const k of PATCH_KEYS) if (k in patch) (before as Record<string, unknown>)[k] = cur[k];
    rawUpdate(id, patch);
    undoRef.current.push({
      label: `edit ${cur.label}`,
      undo: () => rawUpdate(id, before),
      redo: () => rawUpdate(id, patch),
    });
  }, [rawUpdate]);

  const remove = useCallback((id: string) => {
    const snap = mapRef.current.get(id);
    if (!snap) return;
    rawRemove(id);
    undoRef.current.push({
      label: `delete ${snap.label}`,
      undo: () => rawRestore(id, snap, snap.author),
      redo: () => rawRemove(id),
    });
  }, [rawRemove, rawRestore]);

  const restore = useCallback((id: string) => {
    queueRef.current!.enqueue({ kind: "restore", id });
  }, []);

  const applyRemote = useCallback((a: Annotation) => {
    const pending = queueRef.current?.pendingOps().some((o) => o.id === a.id);
    const known_rev = revs.current.get(a.id) ?? -1;
    if (pending || a.rev < known_rev) return;
    revs.current.set(a.id, a.rev);
    known.current.add(a.id);
    if (a.deleted_at) drop(a.id); else put(a);
  }, [drop, put]);

  const list = useMemo(() => [...map.values()].sort((a, b) => a.t_start_s - b.t_start_s), [map]);

  return {
    list, byId: map, status,
    canUndo: undoRef.current.canUndo, canRedo: undoRef.current.canRedo,
    create, update, remove, restore,
    undo: () => undoRef.current.undo(),
    redo: () => undoRef.current.redo(),
    applyRemote,
    retry: () => queueRef.current?.retryNow(),
    reload,
  };
}
