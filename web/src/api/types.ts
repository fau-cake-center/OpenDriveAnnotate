// Types mirror server/src/opendriveannotate/app.py and OpenDriveDB's api/schemas.py.

export type Role = "annotator" | "reviewer" | "admin";
export type TaskStatus = "todo" | "in_progress" | "submitted" | "accepted" | "rejected";
export type AnnKind = "event" | "segment" | "flag";
export type Camera = "road" | "driver";
export type AnnCamera = Camera | "both";
export type Certainty = "sure" | "unsure";

export interface User {
  id: string;
  name: string;
  display_name: string;
  role: Role;
  active: boolean;
  color: string;
}

export interface LoginResult {
  token: string;
  expires_at: string;
  user: User;
}

export interface AttributeDef {
  key: string;
  name: string;
  type: "enum" | "bool" | "text" | "number";
  options?: string[];
  required?: boolean;
}

export interface LabelDef {
  key: string;
  name: string;
  camera: AnnCamera;
  hotkey?: string;
  color?: string;
  description?: string;
  attributes: AttributeDef[];
}

export interface SchemaDefinition {
  events: LabelDef[];
  segments: LabelDef[];
  flags: LabelDef[];
}

export interface Project {
  id: string;
  name: string;
  description: string;
  guidelines: string;
  blind: boolean;
  event_tolerance_s: number;
  archived: boolean;
  created_by: string;
  created_at: string;
  task_counts: Partial<Record<TaskStatus, number>>;
  schema_version: number | null;
  members: User[];
  schema?: SchemaDefinition;
}

export interface SchemaVersion {
  version: number;
  note: string;
  created_by: string;
  created_at: string;
  definition: SchemaDefinition;
}

export interface Task {
  id: string;
  project_id: string;
  recording_id: string;
  alias: string;
  participant_ref: string | null;
  local_date: string | null;
  assignee: string | null;
  status: TaskStatus;
  priority: number;
  overlap_of: string | null;
  schema_version: number | null;
  time_spent_s: number;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  annotation_count?: number;
}

export interface Point {
  lat: number;
  lon: number;
}

export interface VideoAsset {
  id: string;
  camera: string;
  channel: string;
  codec: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  duration_s: number | null;
}

export interface Clip {
  id: string;
  clip_key: string | null;
  recording_id: string | null;
  participant_ref: string;
  started_at_raw: string;
  started_at: string | null;
  time_basis: string | null;
  date_plausible: boolean;
  duration_s: number | null;
  offset_s: number | null;
  match_status: string;
  cameras: string[];
  assets: VideoAsset[];
}

export interface Finding {
  id: string;
  severity: string;
  code: string;
  clip_id?: string | null;
  recording_id?: string | null;
  detail?: Record<string, unknown>;
  created_at?: string;
}

export interface Recording {
  id: string;
  kind: "trip" | "video_session" | string;
  participant_ref: string;
  device_callname?: string | null;
  trip_id?: number | null;
  started_at: string | null;
  ended_at: string | null;
  time_basis: string | null;
  local_date: string | null;
  duration_s: number | null;
  video_s: number | null;
  clip_count: number;
  distance_mi: number | null;
  gps_status: string;
  obd_status: string;
  imu_status: string;
  case_code: string;
  start: Point | null;
  end: Point | null;
  places?: Record<string, string | null> | null;
  tasks_in_project?: number;
}

export interface RecordingDetail extends Recording {
  clips: Clip[];
  findings: Finding[];
}

export interface RecordingPage {
  items: Recording[];
  next_cursor: string | null;
  total: number;
}

export interface SensorStats {
  n: number | null;
  mean: number | null;
  median: number | null;
  sd: number | null;
  min: number | null;
  max: number | null;
}

export type SensorFamily = Record<string, SensorStats | number | null> | null;

export interface TelemetrySummary {
  start_utc?: string;
  end_utc?: string;
  duration_min?: number | null;
  distance_mi?: number | null;
  excluded?: boolean | null;
  sensors?: Record<string, SensorFamily>;
  [k: string]: unknown;
}

export interface Telemetry {
  recording_id: string;
  gps_status: string;
  obd_status: string;
  imu_status: string;
  kind?: string | null;
  origin?: string | null;
  parser?: string | null;
  time_basis?: string | null;
  offset_to_video_s?: number | null;
  alignment_method?: string | null;
  summary: TelemetrySummary | null;
  note: string;
}

export interface Annotation {
  id: string;
  task_id: string;
  author: string;
  schema_version: number;
  kind: AnnKind;
  label: string;
  camera: AnnCamera;
  t_start_s: number;
  t_end_s: number | null;
  clip_id: string | null;
  clip_t_s: number | null;
  certainty: Certainty;
  attributes: Record<string, unknown>;
  note: string;
  rev: number;
  created_at: string | null;
  updated_at: string | null;
  deleted_at: string | null;
}

export type AnnotationCreate = Pick<Annotation, "kind" | "label" | "t_start_s"> &
  Partial<Pick<Annotation, "id" | "camera" | "t_end_s" | "clip_id" | "clip_t_s" | "certainty" | "attributes" | "note">>;

export type AnnotationPatch = Partial<
  Pick<Annotation, "label" | "camera" | "t_start_s" | "t_end_s" | "clip_id" | "clip_t_s" | "certainty" | "attributes" | "note">
>;

export interface Review {
  reviewer: string;
  decision: "accept" | "reject";
  comment: string;
  created_at: string;
}

export interface TaskDetail {
  task: Task;
  project: { id: string; name: string; guidelines: string; blind: boolean; event_tolerance_s: number };
  schema: { version: number; definition: SchemaDefinition; latest_version: number };
  recording: RecordingDetail;
  telemetry: Telemetry | null;
  annotations: Annotation[];
  reviews: Review[];
  siblings: { id: string; assignee: string | null; status: TaskStatus }[];
  can_edit: boolean;
}

export interface Comment {
  id: string;
  task_id: string;
  annotation_id: string | null;
  author: string;
  t_s: number | null;
  body: string;
  resolved: boolean;
  created_at: string;
}

export interface MediaUrl {
  url: string;
  expires_at: number;
  camera: string;
  duration_s: number | null;
}

export interface DbStatus {
  ok: boolean;
  url: string;
  error?: string;
  health?: { status: string; version: string; derived_media: boolean };
  stats?: Record<string, unknown> | null;
}

export interface SubmitProblem {
  annotation_id: string;
  label: string;
  t_start_s: number;
  missing: string;
}

export interface ProjectStats {
  tasks: number;
  by_status: Partial<Record<TaskStatus, number>>;
  annotations: number;
  by_label: Record<string, number>;
  unsure_share: number | null;
  per_annotator: Record<
    string,
    { tasks: number; submitted: number; accepted: number; rejected: number; annotations: number; time_spent_h: number }
  >;
  overlap_pairs: number;
}

export interface EventAgreement {
  a: number;
  b: number;
  matched: number;
  only_a: number;
  only_b: number;
  f1: number | null;
  mean_offset_s: number | null;
}

export interface SegmentAgreement {
  a_s: number;
  b_s: number;
  overlap_s: number;
  iou: number | null;
  kappa_1s: number | null;
}

export interface AgreementReport {
  tolerance_s: number;
  pairs: {
    alias: string;
    a: string | null;
    b: string | null;
    result: {
      events: Record<string, EventAgreement>;
      segments: Record<string, SegmentAgreement>;
      flags: Record<string, { a: number; b: number; both: number }>;
      unsure: { a: number; b: number };
    };
  }[];
  summary: {
    event_f1: Record<string, { mean: number; n: number }>;
    segment_kappa: Record<string, { mean: number; n: number }>;
  };
}
