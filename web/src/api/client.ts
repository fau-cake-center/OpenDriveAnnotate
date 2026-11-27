import type {
  AgreementReport, Annotation, AnnotationCreate, AnnotationPatch, Comment, DbStatus, LoginResult, MediaUrl,
  Project, ProjectStats, RecordingPage, Role, SchemaDefinition, SchemaVersion, Task, TaskDetail, User,
} from "./types";

const TOKEN_KEY = "oda.token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(tok: string | null): void {
  if (tok) localStorage.setItem(TOKEN_KEY, tok);
  else localStorage.removeItem(TOKEN_KEY);
}

/** Error from the API (HTTP status >= 400). `detail` is FastAPI's `detail` (string or object). */
export class ApiError extends Error {
  constructor(public status: number, public detail: unknown) {
    super(typeof detail === "string" ? detail : (detail as { message?: string })?.message ?? `HTTP ${status}`);
  }
}

/** The request never reached the server (offline, server down, CORS...). */
export class NetworkError extends Error {}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

type Query = Record<string, string | number | boolean | null | undefined | string[]>;

function qs(q?: Query): string {
  if (!q) return "";
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, x));
    else p.append(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

async function raw(method: string, path: string, body?: unknown, query?: Query): Promise<Response> {
  const headers: Record<string, string> = {};
  const tok = getToken();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs(query)}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new NetworkError(e instanceof Error ? e.message : "network error");
  }
  if (res.status === 401 && path !== "/auth/login") onUnauthorized?.();
  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      const j = (await res.json()) as { detail?: unknown };
      detail = j.detail ?? j;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, detail);
  }
  return res;
}

async function json<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const r = await raw(method, path, body, query);
  return (await r.json()) as T;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((x: { msg?: string }) => x.msg ?? JSON.stringify(x)).join("; ");
    if (d && typeof d === "object" && "message" in d) return String((d as { message: unknown }).message);
    return `HTTP ${e.status}`;
  }
  if (e instanceof NetworkError) return "Server unreachable";
  return e instanceof Error ? e.message : String(e);
}

export const api = {
  login: (name: string, password: string) => json<LoginResult>("POST", "/auth/login", { name, password }),
  logout: () => json<{ ok: boolean }>("POST", "/auth/logout"),
  me: () => json<User>("GET", "/me"),

  users: () => json<User[]>("GET", "/users"),
  createUser: (b: { name: string; password: string; role: Role; display_name?: string }) =>
    json<User>("POST", "/users", b),
  patchUser: (id: string, b: Partial<{ role: Role; active: boolean; display_name: string; password: string }>) =>
    json<User>("PATCH", `/users/${id}`, b),

  dbStatus: () => json<DbStatus>("GET", "/db/status"),
  dbRecordings: (q: Query) => json<RecordingPage>("GET", "/db/recordings", undefined, q),

  schemaTemplate: () => json<SchemaDefinition>("GET", "/schema-template"),
  projects: () => json<Project[]>("GET", "/projects"),
  project: (id: string) => json<Project>("GET", `/projects/${id}`),
  createProject: (b: {
    name: string; description: string; guidelines: string; blind: boolean; event_tolerance_s: number;
    schema_definition?: SchemaDefinition; member_ids: string[];
  }) => json<Project>("POST", "/projects", b),
  patchProject: (id: string, b: Partial<Pick<Project, "name" | "description" | "guidelines" | "blind" | "event_tolerance_s" | "archived">>) =>
    json<Project>("PATCH", `/projects/${id}`, b),
  setMembers: (id: string, userIds: string[]) => json<Project>("PUT", `/projects/${id}/members`, userIds),
  schemas: (id: string) => json<SchemaVersion[]>("GET", `/projects/${id}/schemas`),
  newSchema: (id: string, definition: SchemaDefinition, note: string) =>
    json<{ version: number }>("POST", `/projects/${id}/schemas`, { definition, note }),

  createTasks: (pid: string, b: { recording_ids: string[]; assignees: string[]; overlap_fraction: number; priority: number }) =>
    json<{ created: number; skipped_existing: string[]; tasks: Task[] }>("POST", `/projects/${pid}/tasks`, b),
  tasks: (pid: string, q: Query = {}) => json<Task[]>("GET", `/projects/${pid}/tasks`, undefined, q),
  nextTask: (pid: string) => json<{ task_id: string | null; review?: boolean }>("GET", "/queue/next", undefined, { project_id: pid }),
  task: (id: string) => json<TaskDetail>("GET", `/tasks/${id}`),
  patchTask: (id: string, b: Partial<{ assignee: string; priority: number; status: "todo" | "in_progress" }>) =>
    json<Task>("PATCH", `/tasks/${id}`, b),
  upgradeSchema: (id: string) => json<Task>("POST", `/tasks/${id}/upgrade-schema`),
  addTime: (id: string, seconds: number) => json<{ time_spent_s: number }>("POST", `/tasks/${id}/time`, { seconds }),
  submit: (id: string) => json<Task>("POST", `/tasks/${id}/submit`),
  review: (id: string, decision: "accept" | "reject", comment: string) =>
    json<Task>("POST", `/tasks/${id}/review`, { decision, comment }),
  reopen: (id: string) => json<Task>("POST", `/tasks/${id}/reopen`),
  media: (taskId: string, clipId: string, camera: string, kind: "mp4" | "jpg" = "mp4") =>
    json<MediaUrl>("GET", `/tasks/${taskId}/media/${clipId}/${camera}`, undefined, { kind }),

  annotations: (taskId: string, includeDeleted = false) =>
    json<Annotation[]>("GET", `/tasks/${taskId}/annotations`, undefined, { include_deleted: includeDeleted }),
  createAnnotation: (taskId: string, b: AnnotationCreate) => json<Annotation>("POST", `/tasks/${taskId}/annotations`, b),
  patchAnnotation: (id: string, rev: number, b: AnnotationPatch) =>
    json<Annotation>("PATCH", `/annotations/${id}`, { ...b, rev }),
  deleteAnnotation: (id: string) => json<Annotation>("DELETE", `/annotations/${id}`),
  restoreAnnotation: (id: string) => json<Annotation>("POST", `/annotations/${id}/restore`),
  annotationHistory: (id: string) =>
    json<{ actor: string; action: string; at: string; before: Annotation | null; after: Annotation | null }[]>(
      "GET", `/annotations/${id}/history`),

  comments: (taskId: string) => json<Comment[]>("GET", `/tasks/${taskId}/comments`),
  addComment: (taskId: string, b: { body: string; t_s: number | null; annotation_id?: string | null }) =>
    json<Comment>("POST", `/tasks/${taskId}/comments`, b),
  resolveComment: (id: string) => json<Comment>("POST", `/comments/${id}/resolve`),

  stats: (pid: string) => json<ProjectStats>("GET", `/projects/${pid}/stats`),
  agreement: (pid: string, includeInProgress = false) =>
    json<AgreementReport>("GET", `/projects/${pid}/agreement`, undefined, { include_in_progress: includeInProgress }),
  exportZip: async (pid: string, acceptedOnly: boolean, includeParticipant: boolean): Promise<{ blob: Blob; filename: string }> => {
    const r = await raw("GET", `/projects/${pid}/export`, undefined, {
      accepted_only: acceptedOnly, include_participant: includeParticipant,
    });
    const cd = r.headers.get("Content-Disposition") ?? "";
    const m = /filename="([^"]+)"/.exec(cd);
    return { blob: await r.blob(), filename: m?.[1] ?? "export.zip" };
  },
};

export function wsUrl(taskId: string): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws/tasks/${taskId}?token=${encodeURIComponent(getToken() ?? "")}`;
}
