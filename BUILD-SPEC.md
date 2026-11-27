# OpenDrive — Build Specification

**Systems:** OpenDriveDB (Project 1) and OpenDriveAnnotate (Project 2)
**Organization:** FAU CAKE Center · NSF IUCRC project "Developing Open-Source Driving Video Datasets"
**Existing repo:** `github.com/fau-cake-center/OpenDriveDB` (documentation foundation, M0)
**Purpose of this file:** a complete, ordered brief for building both systems, written so a developer or an AI coding agent (for example Claude Code) can work through it phase by phase.

---

## 0. How to use this file

1. Put this file in the root of each repository as `BUILD-SPEC.md`, and add a short `CLAUDE.md` that says: *"Follow BUILD-SPEC.md. Work one phase at a time. Stop at every 🛑 gate and report before continuing."*
2. Fill in **§3 Project inputs** before Phase 1. Anything left as `TBD` must stay pluggable in code. Don't hard-code a guess.
3. Build in the order of §8 (OpenDriveDB) and then §9 (OpenDriveAnnotate). Each phase has a **Definition of Done (DoD)**. A phase is complete only when its DoD checks pass.
4. 🛑 **Gates** are points where a human must review the findings before coding continues. The most important one is the end of Phase 1 (data inspection): parsers are written against what the real files contain, not against assumptions.

---

## 1. Goals

| # | Goal | Source |
|---|------|--------|
| G1 | Organize the existing **10,000+ ASF driving videos** (two cameras: road-facing and driver-facing) with their **GPS and OBD telemetry** | Proposal, R01–R02 |
| G2 | Provide **standardized indexing and query APIs** over video and spatial telemetry | Proposal P01 |
| G3 | Provide a **streaming framework** for video with synchronized telemetry | Proposal P01 (definition in §3) |
| G4 | Let **authorized users download the full dataset** under temporary authorization | R07, R08 |
| G5 | Provide a **collaborative web portal** where distributed teams sync, tag and review video with GPS data (WebRTC + spatial rendering) | Proposal (OpenDriveAnnotate) |
| G6 | Release both systems as **open-source software on GitHub**, as the foundation for an NSF PESOS ecosystem proposal | R06, proposal |
| G7 | Work **without LiDAR or radar pipelines**: camera video plus telemetry only | Proposal P04 |

---

## 2. Non-negotiable rules

These come from the confirmed requirements and handling principles. Every phase must respect them, and tests must enforce them where possible.

1. **Originals are read-only.** Never overwrite, rename, move, convert in place, or write into the official dataset location (R03). Open source files read-only. Integrity is verified with checksums before and after every ingest run.
2. **Official data stays in FAU-designated storage** (R04). The software reads it through a configurable storage adapter; it never copies the official collection into the repo or into an unapproved location.
3. **Missing means missing.** A missing GPS or OBD stream is stored as an explicit status, never as zeros, empty strings or fabricated values.
4. **Timestamps and units as recorded.** Store the raw source value and its source unit or time basis. A normalized value is a separate, nullable column with a recorded method. No assumed UTC, no silent interpolation.
5. **Report, don't guess.** Orphan telemetry (no matching video), ambiguous matches and unreadable files are recorded as findings for review, never discarded or attached arbitrarily.
6. **Access policy is separate from record metadata.** Authorization lives in its own module and tables behind an interface. **FAU decides the authentication layer** (D06), so the code ships with a pluggable provider and a development-only stub.
7. **No research data in Git.** No real video, telemetry, frames, thumbnails, participant faces or GPS traces may be committed, including in tests, docs or screenshots. Tests use synthetic fixtures only (R05).
8. **Two repositories.** OpenDriveDB and OpenDriveAnnotate are separate repos (D01). Annotate talks to DB only through DB's public API.
9. **Portable.** It must run on a personal, lab or work computer (D07): one `docker compose up` for the full stack, plus a documented non-Docker path for the CLI.

---

## 3. Project inputs (fill in before Phase 1)

| Input | Value | Notes |
|-------|-------|-------|
| Dataset root path(s) | `TBD` | Read-only mount of the FAU storage location |
| Storage type | `TBD` (local/NFS/SMB · S3-compatible · other) | Selects the storage adapter |
| Machine for indexing | `TBD` | CPU, RAM, disk free for the DB and any derived media |
| Data-handling permission | `TBD` | Where real data may be processed; IRB or data-use terms |
| **Derived media allowed?** | `TBD` (yes/no + location) | **Required for browser playback.** Browsers can't play ASF, so streaming and annotation need H.264 MP4/HLS proxies stored *separately* from the originals. Without approval, playback stays limited to download. |
| Telemetry layout | Fill in from Phase 1 findings | Separate files, embedded streams, or only burned into the video as an on-screen overlay |
| Authentication provider | `TBD` (FAU SSO via SAML/OIDC · other) | FAU decides. Build against the `AuthProvider` interface. |
| Temporary-access policy | `TBD` | Lifetime, who grants access, resume behavior, audit requirements |
| "Streaming" definition | `TBD`; default in §8 Phase 5 | Recorded playback with synced telemetry (default), live ingest, or both |
| Priority queries for v1 | `TBD`; defaults in §8 Phase 4 | The questions v1 must answer |
| License | `TBD` (MIT · Apache-2.0 · GPL-3.0) | Needed before public release. Apache-2.0 is a common choice for research infrastructure. |
| Public sample policy | `TBD` | Whether any de-identified sample may be released |

---

## 4. Technology stack

The stack was deliberately not chosen before the data could be inspected (A01). This is the recommended default. If Phase 1 findings argue against a choice, change it and record the reason in `docs/decisions/`.

### OpenDriveDB
| Concern | Choice | Why |
|---|---|---|
| Language | **Python 3.12** | Team background; strong media and geospatial libraries |
| Packaging | **uv** + `pyproject.toml` | Fast, reproducible installs |
| API | **FastAPI** + Pydantic v2 | Typed, auto-generated OpenAPI docs |
| Database | **PostgreSQL 16 + PostGIS 3** | Spatial queries on GPS tracks; mature and open source |
| ORM / migrations | SQLAlchemy 2 + **Alembic** | |
| Media probing | **ffprobe** (FFmpeg) via subprocess, JSON output | Reads ASF metadata reliably, read-only |
| Proxies / HLS (if allowed) | **FFmpeg** → H.264 MP4 + HLS segments | Browser-playable derived media |
| Background jobs | **Dramatiq** or **RQ** with Redis | Ingest and transcode queues |
| CLI | **Typer** | `opendrivedb inspect / ingest / verify / export` |
| Telemetry parsing | Plugin parsers (`parsers/`) selected by Phase 1 findings | CSV/NMEA/GPX/JSON/OBD-log, or embedded streams |
| Tests | pytest, hypothesis, testcontainers-postgres | |
| Lint / format | ruff, mypy (strict on `core/`) | |
| Containers | Docker Compose: `db`, `api`, `worker`, `redis`, `media` (nginx for HLS) | |
| CI | GitHub Actions: lint, type-check, tests, build images | |

### OpenDriveAnnotate
| Concern | Choice | Why |
|---|---|---|
| Frontend | **React 18 + TypeScript + Vite** | |
| UI kit | Tailwind CSS + Radix UI primitives | Accessible components |
| Video | HTML5 `<video>` + **hls.js**, frame-accurate seeking via `requestVideoFrameCallback` | Plays DB's HLS proxies |
| Map / spatial rendering | **MapLibre GL JS** (open source) + OpenStreetMap tiles | Route polyline and a live position marker synced to video time |
| Telemetry charts | uPlot | Fast time-series charts for speed and OBD |
| Real-time collaboration | **WebSocket** room server (authoritative session clock) + **WebRTC** data channels / optional audio for peer sessions | Proposal names WebRTC; WebSocket handles signaling and is the fallback |
| Backend | **FastAPI** (Python, same conventions as DB) + PostgreSQL | Annotation storage, sessions, reviews |
| Realtime server | FastAPI WebSockets + Redis pub/sub | Multiple instances can share rooms |
| Auth | Same `AuthProvider` interface as DB (OIDC-ready) | One sign-on across both |
| Tests | Vitest + Testing Library (frontend), Playwright (end-to-end), pytest (backend) | |

---

## 5. Architecture

```text
                    FAU-designated storage (READ-ONLY)
                    ┌───────────────────────────────┐
                    │ ASF videos · GPS · OBD files  │
                    └──────────────┬────────────────┘
                                   │ storage adapter (read-only)
┌──────────────────────────────────┼──────────────────────────────────────┐
│ OpenDriveDB                      ▼                                      │
│  CLI: inspect → ingest → verify     Workers: probe, parse, transcode*   │
│        │                               │                                │
│        ▼                               ▼                                │
│  PostgreSQL + PostGIS  ◄──────── Index & telemetry tables               │
│        │                                                                │
│  FastAPI  /api/v1:  recordings · search · telemetry · stream · access   │
│        │                         │                                      │
│        │                 Derived store* (HLS proxies, thumbnails)       │
└────────┼─────────────────────────┼──────────────────────────────────────┘
         │ REST + OpenAPI          │ HLS (signed URLs)
┌────────┼─────────────────────────┼──────────────────────────────────────┐
│ OpenDriveAnnotate                ▼                                      │
│  React app: video player · map · charts · labels · review queue         │
│        │  REST                    ▲ WebSocket / WebRTC (session sync)   │
│  FastAPI backend: projects · label schemas · annotations · reviews      │
│        └── PostgreSQL (annotation DB) + Redis (rooms)                   │
└─────────────────────────────────────────────────────────────────────────┘
 * only if derived media is approved (§3)
```

---

## 6. Repository layouts

### `OpenDriveDB/`
```text
OpenDriveDB/
├── BUILD-SPEC.md, CLAUDE.md, README.md, ROADMAP.md, LICENSE (after decision)
├── docs/
│   ├── decisions/            # ADRs: 0001-stack.md, 0002-telemetry-format.md, …
│   ├── data-profile.md       # Phase 1 output (aggregate findings only, no raw data)
│   ├── api.md                # generated from OpenAPI + examples
│   └── deployment.md
├── src/opendrivedb/
│   ├── config.py             # pydantic-settings; all paths/env here
│   ├── storage/              # StorageAdapter: local.py, s3.py (read-only interface)
│   ├── inspect/              # Phase 1 profiler
│   ├── probe/                # ffprobe wrapper → VideoMetadata
│   ├── parsers/              # telemetry plugins: base.py, gps_*.py, obd_*.py, overlay_ocr.py (optional)
│   ├── associate/            # video↔telemetry matching rules + findings
│   ├── ingest/               # idempotent ingest pipeline, run tracking
│   ├── integrity/            # hashing, before/after verification
│   ├── media/                # proxy/HLS/thumbnail generation (feature-flagged)
│   ├── db/                   # models.py, session.py, migrations/ (alembic)
│   ├── api/                  # FastAPI app, routers/, schemas/
│   ├── access/               # AuthProvider, grants, signed URLs, audit log
│   ├── export/               # dataset packaging / manifest download
│   └── cli.py                # Typer entry point
├── tests/
│   ├── fixtures/synthetic/   # generated, never real data
│   ├── unit/ integration/ e2e/
│   └── conftest.py
├── scripts/make_synthetic_dataset.py
├── docker-compose.yml, Dockerfile, .env.example
└── .github/workflows/ci.yml
```

### `OpenDriveAnnotate/`
```text
OpenDriveAnnotate/
├── BUILD-SPEC.md, CLAUDE.md, README.md, LICENSE
├── web/                      # React + TS + Vite
│   └── src/
│       ├── api/              # typed client generated from both OpenAPI specs
│       ├── player/           # VideoPlayer, frame clock, dual-camera view
│       ├── map/              # MapLibre route + position marker
│       ├── charts/           # speed / OBD time series
│       ├── annotate/         # timeline, label palette, event and segment tools
│       ├── review/           # review queue, diff, accept/reject
│       ├── session/          # WebSocket + WebRTC sync client
│       └── pages/
├── server/                   # FastAPI backend
│   └── src/opendriveannotate/
│       ├── db/ (models, alembic)
│       ├── api/ (projects, schemas, annotations, reviews, exports)
│       ├── realtime/ (rooms, presence, clock sync, WebRTC signaling)
│       └── auth/ (same AuthProvider interface)
├── e2e/                      # Playwright
├── docker-compose.yml        # web, server, annotate-db, redis (+ points at OpenDriveDB API)
└── .github/workflows/ci.yml
```

---

## 7. Data model

### 7.1 OpenDriveDB (PostgreSQL + PostGIS)

```sql
-- Provenance of every source file; originals are referenced, never copied
source_file(
  id uuid pk, storage_uri text unique, rel_path text, size_bytes bigint,
  mtime timestamptz, sha256 text, kind text,          -- video|gps|obd|other
  first_seen_run uuid fk ingest_run, last_verified_at timestamptz,
  readable boolean, error text null)

-- One driving recording (one trip segment); IDs come from Phase 1 findings
recording(
  id uuid pk, external_key text unique,               -- derived from naming/manifest rule (ADR)
  participant_ref text null,                          -- pseudonymous only, never names
  started_at_raw text null, started_at timestamptz null, time_basis text null,
  duration_s numeric null,
  gps_status  text not null,  -- present|confirmed_absent|not_inspected|unreadable|ambiguous
  obd_status  text not null,  -- same enum
  case_code   char(1) generated (A|B|C|D from statuses),
  bbox geography(Polygon) null, route geography(LineString) null,
  created_at, updated_at)

video_asset(
  id uuid pk, recording_id fk, source_file_id fk,
  camera text,              -- road|driver|unknown  (two-camera rig)
  container text, codec text, width int, height int, fps numeric,
  duration_s numeric, start_pts numeric, has_overlay boolean null,
  probe_json jsonb)

telemetry_stream(
  id uuid pk, recording_id fk, source_file_id fk null,
  kind text,                -- gps|obd
  origin text,              -- separate_file|embedded_stream|overlay_ocr
  parser text, parser_version text,
  fields jsonb,             -- [{name, unit_raw, unit_norm}]
  sample_count int, time_basis text, offset_to_video_s numeric null,
  alignment_method text null, alignment_confidence numeric null)

gps_point(
  stream_id fk, t_raw text, t timestamptz null, t_video_s numeric null,
  geom geography(Point,4326), speed_raw numeric null, speed_unit text null,
  heading numeric null, extra jsonb)                  -- partition by stream or BRIN on t

obd_sample(
  stream_id fk, t_raw text, t timestamptz null, t_video_s numeric null,
  pid text, value_raw text, value numeric null, unit text null)

finding(                    -- report, don't guess
  id uuid pk, run_id fk, severity text, code text, -- ORPHAN_TELEMETRY|AMBIGUOUS_MATCH|UNREADABLE|CLOCK_MISMATCH|…
  source_file_id fk null, recording_id fk null, detail jsonb, resolved_by text null)

ingest_run(id uuid pk, started_at, finished_at, mode text, stats jsonb,
           integrity_before text, integrity_after text, ok boolean)

derived_asset(              -- only if approved; stored outside originals
  id uuid pk, video_asset_id fk, kind text, -- hls|mp4_proxy|thumbnail|sprite
  uri text, params jsonb, created_at)

-- access schema (separate from records)
access.grant(id uuid pk, subject text, scope text, -- recording:<id>|dataset:full
             expires_at timestamptz, granted_by text, revoked_at null, created_at)
access.audit(id bigserial, subject text, action text, target text, at timestamptz, ip inet, ok bool)
```

Indexes: GiST on `recording.route` and `gps_point.geom`; BRIN on `gps_point.t`; B-tree on `recording(case_code)`, `video_asset(camera)`, `telemetry_stream(kind)`.

### 7.2 OpenDriveAnnotate

```sql
project(id, name, description, created_by, created_at)
label_schema(id, project_id, version, definition jsonb)  -- event types, segment types, attributes
task(id, project_id, recording_id text,                  -- OpenDriveDB recording id (string ref, no FK across services)
     assignee, status)                                   -- todo|in_progress|submitted|in_review|accepted|rejected
annotation(id, task_id, author, schema_version,
     kind,                 -- event (instant) | segment (time range) | frame_box (optional)
     t_start_s, t_end_s null, camera, label, attributes jsonb,
     geom geography null,  -- position at event, copied from DB telemetry
     created_at, updated_at, deleted_at null)
review(id, task_id, reviewer, decision, comment, created_at)
session(id, task_id, host, created_at, ended_at)         -- collaborative review sessions
```

Annotation export format: JSON Lines (one annotation per line) plus a `manifest.json` with the schema version, recording IDs and tool version. Add an optional COCO-style export for `frame_box`.

---

## 8. OpenDriveDB — phases

### Phase 1 · Data inspection (M1) 🛑
**Build:** `opendrivedb inspect <root> --sample N --out docs/data-profile.md --json reports/profile.json`
- Walk the tree read-only. Count files by extension and size, and build a directory-pattern histogram.
- `ffprobe` a stratified sample of videos (across folders and sizes): container, codecs, streams (look for **embedded data or subtitle streams** that might hold GPS), duration, resolution, fps, creation time.
- Detect the **two-camera layout**: naming pattern, a folder split, or a dual-stream file.
- Find telemetry files. Sniff their format (CSV headers, NMEA sentences, GPX/KML, JSON, binary) and report fields, units and sampling rate.
- **Overlay check:** sample frames reveal a GPS/speed stamp burned into the video (seen in the dataset collage). Record whether a machine-readable source also exists. OCR of the overlay is a **fallback only**, flagged `origin=overlay_ocr` with a confidence value.
- Matching evidence: how a video and its telemetry pair up (shared stem, time window, manifest), plus counts of the four cases A–D, orphans and ambiguous matches.
- Write aggregate findings only. **No raw values, coordinates, frames or names in the report.**

**DoD:** the profile covers 100% of files by count and a sample of at least 200 videos. Integrity hashes of the sampled files match before and after the run. The run makes zero writes under the dataset root, enforced by the read-only adapter plus a test.
🛑 **Gate:** a human reviews `data-profile.md` and approves ADRs for: recording identity rule, telemetry parsers, time basis and alignment, camera mapping, and whether derived media is allowed.

### Phase 2 · Foundation (in parallel with Phase 1 where possible)
- Repo scaffolding per §6: uv, ruff, mypy, pytest, pre-commit, Docker Compose (PostGIS, Redis), CI.
- `config.py` with `.env.example`. `StorageAdapter` (read-only `open`, `stat`, `list`; any write raises).
- `scripts/make_synthetic_dataset.py`: generates cases A–D plus negative cases using `ffmpeg -f lavfi testsrc … -f asf`, synthetic GPS along a fake route and synthetic OBD. Every file is labeled `SYNTHETIC` in its name and metadata.
- Alembic migration 0001 for the §7.1 schema.

**DoD:** `docker compose up` gives a healthy DB and API at `/health`. CI is green. The synthetic dataset generates in under a minute.

### Phase 3 · Ingest and index (M3 core MVP)
- `opendrivedb ingest <root> [--since RUN] [--dry-run]`: **idempotent and resumable**. A file is skipped when its path, size, mtime and hash are unchanged.
- Pipeline: hash → probe video → parse telemetry with the plugin selected by ADR → associate → set statuses → build `route`/`bbox` → write findings.
- Parallel workers with a configurable worker count. Progress bar plus a per-run JSON report.
- `opendrivedb verify`: re-hash the originals against `source_file.sha256` and report any drift.

**DoD:** the full synthetic set ingests with the expected A–D counts. Re-running ingests 0 new files. A forced orphan and an ambiguous match produce findings. An integrity test proves the originals are byte-identical after ingest. On the real dataset, record throughput (files/hour) in `docs/data-profile.md`.

### Phase 4 · Query API (M4, part 1)
`/api/v1` (OpenAPI at `/docs`):
| Endpoint | Purpose |
|---|---|
| `GET /recordings` | Filter: `case`, `gps_status`, `obd_status`, `camera`, `started_after/before`, `min/max_duration`, `bbox`, `near=lat,lon,radius_m`, `has_overlay`. Paginated with a cursor. |
| `GET /recordings/{id}` | Metadata, assets, streams, findings |
| `GET /recordings/{id}/telemetry?kind=gps&from=&to=&fmt=json|geojson|csv` | Raw and normalized samples on the video timeline |
| `GET /recordings/{id}/route.geojson` | Route for maps |
| `POST /search/spatial` | GeoJSON polygon → recordings intersecting it |
| `GET /stats` | Counts by case, camera, duration histogram, coverage (aggregate only) |
| `GET /findings` | Data-quality findings for review |

Default v1 queries (confirm in §3): recordings by telemetry case; by area or near a point; by time window; by duration; video-only recordings; recordings with alignment problems.

**DoD:** every endpoint has request/response schemas, examples, and tests against synthetic data, including the "missing ≠ zero" assertions. p95 latency under 300 ms for filtered list queries on the full index (measure on the real data).

### Phase 5 · Streaming and access (M4, part 2)
**Default streaming definition** (replace it if §3 says otherwise): *recorded-video playback over HLS with telemetry served on the same timeline*.
- If derived media is approved: a transcode worker creates H.264 HLS renditions (e.g. 720p), thumbnails and sprite sheets in the derived store, tracked in `derived_asset`. It is queued on demand or in batch.
- `GET /recordings/{id}/stream/{camera}/master.m3u8` returns a short-lived **signed URL**.
- `GET /recordings/{id}/telemetry/stream` uses Server-Sent Events, pushing samples paced to the playback clock (for live-style consumers).
- **Access:** `AuthProvider` interface (`authenticate(request) -> Subject`), with a dev provider that uses a static token and an OIDC provider stub ready for FAU SSO. Grants carry `scope` and `expires_at`. Every download and stream request is audited.
- **Dataset download (R08):** `POST /exports` creates a manifest-based export (recording list + checksums). Downloads use resumable HTTP range requests on signed, expiring URLs. `opendrivedb export --manifest` covers bulk transfer.

**DoD:** an expired or revoked grant gets denied. A valid grant can resume an interrupted download. Checksums match after download. Playback works in Chrome, Firefox and Safari. Telemetry stays within ±1 frame of the video timeline on the synthetic fixtures.

### Phase 6 · Release (M5)
- License file, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md` (data handling), `CITATION.cff`.
- Docs: install (Docker and bare), configuration, an ingest walkthrough on the synthetic data, API guide, architecture.
- Versioned release `v1.0.0` with container images on GHCR and a changelog.
- 🛑 **Gate:** a human checks the release for any real data, paths, credentials or participant information before making anything public.

---

## 9. OpenDriveAnnotate — phases

Starts after OpenDriveDB Phase 4 is stable (D01). It consumes DB's API only.

### Phase A1 · Scaffold
React + Vite + TS app with routing. FastAPI backend, annotation DB migrations (§7.2), Docker Compose. A typed API client generated from both OpenAPI specs. CI.

### Phase A2 · Viewer
- Recording browser driven by DB's `/recordings` filters, with a map of results.
- **Player page:** dual-camera view (road and driver, switchable or side-by-side). MapLibre route with a moving position marker synced to `currentTime`. Speed and OBD charts with a playhead. Scrubbing in any panel moves all panels.
- Missing telemetry is shown as an explicit "No GPS / No OBD for this recording" state, never as an empty map at 0,0.

**DoD:** sync drift under 1 frame on synthetic fixtures. Seeking from the map jumps the video to the nearest sample.

### Phase A3 · Annotation tools
- The project admin defines a **label schema** (JSON), e.g. events: *hard brake, lane change, near miss, distraction, stop-sign compliance*; segments: *highway, urban, night, rain*. The schema is versioned.
- Keyboard-first tagging: a hotkey drops an event at the playhead, and press-and-hold marks a segment. Attributes go in a side panel. Each annotation stores the GPS position at its time.
- Autosave, an undo/redo stack, and offline-tolerant queueing.

**DoD:** create, edit and delete for events and segments, with schema validation on server and client. Exports validate against the export JSON schema.

### Phase A4 · Collaboration (WebRTC + spatial rendering)
- **Sessions:** a host opens a review room and others join. A WebSocket room server holds the authoritative clock. Play, pause, seek and rate are broadcast, and clients correct drift.
- **WebRTC:** peer data channels carry low-latency cursor and playhead presence, with optional voice. Signaling runs over the same WebSocket. Clients fall back to WebSocket-only sync when peer-to-peer fails.
- Presence avatars, live annotation updates for everyone in the room, and a "follow host" toggle.

**DoD:** 5 clients in a room stay within 150 ms of the host clock. Annotations made by one client appear for the others in under 1 s. Sync keeps working with WebRTC disabled.

### Phase A5 · Review workflow
Task assignment, then submit, then a reviewer accepts or rejects with comments. Inter-annotator comparison on the same recording (overlap and agreement summary). Exports go to JSONL and to an "accepted only" dataset release.

### Phase A6 · Release
Same release checklist as DB Phase 6, plus a demo that runs end-to-end on the synthetic dataset.

---

## 10. Testing strategy

| Layer | What | Where |
|---|---|---|
| Synthetic fixtures | Cases A–D, orphan telemetry, ambiguous match, unreadable video, clock offset, unit variants | `tests/fixtures/synthetic/` (generated, git-ignored, or tiny and committed) |
| Unit | Parsers, association rules, status logic, signed URLs, grant expiry | pytest |
| Property-based | Parsers never emit 0 for missing values; round-trips of time conversion | hypothesis |
| Integration | Ingest → query against PostGIS in testcontainers | pytest |
| Integrity | Hash the originals before and after every ingest/verify test, and assert identical | pytest fixture `assert_originals_unchanged` |
| API contract | OpenAPI schema snapshot tests | pytest |
| Frontend | Components, sync math | Vitest |
| End-to-end | Browse → play → annotate → review → export; multi-client session | Playwright |
| Real-data smoke | Aggregate checks on the real dataset (counts, timings), run only on the approved machine and never in CI | `make smoke-real` |

Target: at least 85% line coverage on `src/opendrivedb/{associate,parsers,ingest,access}`.

---

## 11. Security and privacy

- **Participants are identifiable.** The driver-facing camera shows faces, and GPS traces can reveal homes and workplaces. Treat all real data as restricted research data under the study's IRB and data-use terms.
- Keep real data, derived media and DB dumps out of the repo. `.gitignore` covers `data/`, `derived/`, `*.asf`, `*.mp4`, `*.m3u8`, `*.ts`, `*.csv` outside fixtures, and `.env`.
- Logs and findings hold IDs and aggregate facts, never coordinates or frame images.
- Optional, for any future public release: face blurring of the driver camera, GPS fuzzing or truncation near the start and end of trips, and removal of the overlay stamp. Build these as an `export --deidentify` pipeline and gate it on approval.
- Use signed, short-lived URLs for all media. Audit every access. Enforce TLS in deployment. Keep secrets in the environment or a secret manager only.

---

## 12. Milestone map

| Milestone | OpenDriveDB | OpenDriveAnnotate |
|---|---|---|
| M0 Foundation | ✅ Done (docs repo) | — |
| M1 Data understood | Phase 1 🛑 | — |
| M2 Architecture | ADRs approved, Phase 2 | — |
| M3 Core MVP | Phase 3 | — |
| M4 Functional system | Phases 4–5 | Phases A1–A3 |
| M5 Release | Phase 6 | Phases A4–A6 |

---

## 13. Open decisions log

Track each as an ADR in `docs/decisions/` and link it here when it's resolved.

| ID | Decision | Owner | Status |
|---|---|---|---|
| Q1 | Recording identity and trip segmentation rule | Dev + PI | From Phase 1 |
| Q2 | Telemetry source of truth: file, embedded or overlay | Dev | From Phase 1 |
| Q3 | Derived media permitted, and where it's stored | FAU / PI | Open |
| Q4 | Authentication provider and integration | FAU | Open |
| Q5 | Temporary-access lifetime, granting authority, resume | FAU / PI | Open |
| Q6 | Streaming definition (playback vs live ingest) | PI | Default in Phase 5 |
| Q7 | v1 priority queries | PI + users | Defaults in Phase 4 |
| Q8 | License | PI / FAU tech transfer | Open |
| Q9 | Public sample or de-identified release | IRB / PI | Open |

---

## 14. Kick-off prompt for a coding agent

Paste this into Claude Code (or brief a developer with it) in the `OpenDriveDB` repo:

> Read `BUILD-SPEC.md` fully. Start with Phase 2 scaffolding and the synthetic dataset generator, then build Phase 1's `opendrivedb inspect` command. Respect every rule in §2. In particular, the dataset root must be accessed only through the read-only `StorageAdapter`, with a test proving no writes. Run `inspect` against `<DATASET_ROOT>` with `--sample 200`, write `docs/data-profile.md` with aggregate findings only, then **stop at the 🛑 gate** and summarize: file counts by type, video formats, camera layout, where GPS/OBD actually live (files, embedded streams or overlay only), how videos pair with telemetry, the A–D case counts, and every open question that blocks the parsers. Don't write telemetry parsers until I approve the findings.
