<div align="center">

# OpenDriveAnnotate

**Collaborative, keyboard-first annotation of two-camera naturalistic driving video**

[![CI](https://github.com/fau-cake-center/OpenDriveAnnotate/actions/workflows/ci.yml/badge.svg)](https://github.com/fau-cake-center/OpenDriveAnnotate/actions/workflows/ci.yml)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-server-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React_18-TypeScript-61DAFB?logo=react&logoColor=black)
![Status](https://img.shields.io/badge/status-pilot-orange)

[User guide (PDF)](docs/user-guide/OpenDriveAnnotate-User-Guide.pdf) ·
[Features](#features) ·
[Quick start](#quick-start) ·
[Architecture](#architecture) ·
[Security](SECURITY.md)

<img src="docs/user-guide/img/10-workspace.jpg" alt="OpenDriveAnnotate workspace: synced road and driver cameras, label palette, timeline and label editor" width="100%">

<sub>Screenshot taken on the synthetic demo dataset (test patterns, invented IDs). No research data is shown anywhere in this repository.</sub>

</div>

---

OpenDriveAnnotate lets a research team label driving recordings: a **road-facing** and a **driver-facing** camera
played in sync across a whole trip, with the trip's telemetry summary alongside. Annotators mark events, segments and
data-quality problems with single keystrokes, and reviewers accept or reject the work. The team measures
inter-annotator agreement and exports a versioned, citable label set.

It is Project 2 of the FAU CAKE NSF IUCRC project *Developing Open-Source Driving Video Datasets*. Its companion,
**[OpenDriveDB](https://github.com/fau-cake-center/OpenDriveDB)**, indexes the raw dataset. OpenDriveAnnotate reads
recordings, telemetry and short-lived signed video links **only through the OpenDriveDB API**. It never touches the
original files.

## Features

| | |
|---|---|
| 🎬 **Dual synced player** | Road and driver cameras locked together across the whole trip; clips shown as islands with the gaps between them; frame stepping at 15 fps; side-by-side, picture-in-picture or single layout |
| ⌨️ **Keyboard-first labelling** | Events (instants), segments (ranges) and clip flags from a versioned label schema; one hotkey per label; required attributes; *sure / unsure* certainty on every label |
| 🧭 **Trip context** | Duration, distance, start/end map, OBD and IMU summary statistics, with an explicit "not observed" state for every missing signal (never a silent zero) |
| 💾 **Never lose work** | Autosave, an offline queue that replays on reconnect, undo/redo, optimistic concurrency, and a full append-only history for every label |
| 👥 **Team workflow** | Admin / reviewer / annotator roles; a "Start next task" queue with priorities; submit → accept / reject; comments pinned to a moment in the recording; time tracking |
| 🕶️ **Blind mode** | Annotators see neutral aliases instead of participant IDs, device names or trip IDs, in the UI, the API and live sessions |
| 📊 **Agreement** | Overlap tasks for a second annotator; per-label event F1 (± tolerance), segment Cohen's κ and IoU; unsure labels reported separately |
| 🔴 **Live review sessions** | Shared clock with follow-host, presence, chat with timestamps, labels propagated in real time, optional WebRTC voice |
| 📦 **Export** | ZIP with `annotations.jsonl`, `manifest.json` and `schemas.json`, accepted work only by default, with times on the OpenDriveDB timeline and per clip |

Each feature is traced to a property of the dataset in [docs/FEATURES.md](docs/FEATURES.md).

<table>
  <tr>
    <td width="50%"><img src="docs/user-guide/img/04-recordings.jpg" alt="Recordings and task creation"><br><sub><b>Create tasks</b>: filter recordings by completeness, assign round-robin, set overlap.</sub></td>
    <td width="50%"><img src="docs/user-guide/img/13-trip-panel.jpg" alt="Trip context panel"><br><sub><b>Trip context</b>: telemetry summary with explicit missing states.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/user-guide/img/18-live-session.jpg" alt="Live review session"><br><sub><b>Live session</b>: follow the host, presence, timestamped chat.</sub></td>
    <td><img src="docs/user-guide/img/21-agreement.jpg" alt="Agreement report"><br><sub><b>Agreement</b>: per-label F1 and κ across overlapping annotators.</sub></td>
  </tr>
</table>

## Quick start

### Prerequisites

* Python 3.10+, Node.js 18+
* A running **OpenDriveDB** API (default `http://127.0.0.1:8100`) and a service token whose subject has a
  `media:view` grant:
  ```bash
  opendrivedb access grant annotate-service --scope media:view --hours 720
  ```

### 1. Server

```bash
cd server
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cp .env.example .env               # set ODA_DB_API_TOKEN and ODA_DATA_DIR (outside the repo)

opendriveannotate user add <admin-name> --role admin    # prompts for a password
opendriveannotate check            # verifies the OpenDriveDB connection
opendriveannotate serve            # API + docs at http://127.0.0.1:8200/docs
```

### 2. Web app

```bash
cd web
npm install
npm run dev                        # http://localhost:5173 (proxies /api and /ws to :8200)
```

**Single-port deployment:** run `npm run build` and set `ODA_WEB_DIST=../web/dist`; the server then serves the
app at `http://127.0.0.1:8200`.

**Docker:** set `ODA_PG_PASSWORD` in a local `.env`, then run `docker compose up` (PostgreSQL + server). Point
`ODA_DB_API_URL` at OpenDriveDB.

> [!IMPORTANT]
> The servers listen on `127.0.0.1` only. Put an HTTPS reverse proxy in front before anyone connects from another
> machine: the driver camera shows identifiable people. See [SECURITY.md](SECURITY.md).

### Try it without research data

OpenDriveDB ships a synthetic dataset generator (`scripts/make_synthetic_dataset.py`) that produces the same layout
with test-pattern video and invented IDs. Every screenshot in this repository was taken that way.

## Typical workflow

```mermaid
flowchart LR
  A[Admin: create project<br/>and label schema] --> B[Admin: pick recordings,<br/>create tasks + overlap]
  B --> C[Annotator: Start next task,<br/>label with hotkeys]
  C --> D[Submit for review]
  D -->|reject + comments| C
  D -->|accept| E[Agreement report]
  E --> F[Export accepted labels]
```

1. **Admin** creates users and a project (blind mode on, default or custom schema).
2. **Admin** filters recordings (e.g. case A, a date), selects them and creates tasks, shared round-robin, with
   e.g. 20 % overlap for agreement.
3. **Annotators** press **Start next task**, label with hotkeys (`H` lists them all), and submit.
4. **Reviewers** accept or reject with time-anchored comments; difficult cases are discussed in a live session.
5. **Agreement** shows per-label F1 / κ; **Export** downloads the accepted label set.

The full walkthrough, with screenshots for every role, is in the
**[user guide](docs/user-guide/OpenDriveAnnotate-User-Guide.pdf)**.

## Architecture

```text
┌──────────────────────────┐   REST + WebSocket   ┌──────────────────────────────┐   REST (token)   ┌──────────────────┐
│ web/  React 18 + TS +    │ ───────────────────► │ server/  FastAPI + SQLAlchemy│ ───────────────► │ OpenDriveDB API  │
│ Vite (player, timeline,  │ ◄─────────────────── │ users · projects · tasks ·   │ ◄─────────────── │ recordings, trip │
│ label editor, live room) │   signed video URLs  │ labels + history · rooms     │  signed media    │ summaries, video │
└──────────────────────────┘                      └──────────────┬───────────────┘                  └──────────────────┘
                                                                 │
                                                   SQLite (dev) / PostgreSQL
```

| Path | Contents |
|---|---|
| `server/` | FastAPI app, SQLAlchemy models, auth (PBKDF2, hashed tokens), label-schema validation, agreement metrics, WebSocket rooms, OpenDriveDB client, CLI |
| `web/` | React 18 + TypeScript + Vite single-page app: dual player, timeline, label editor, review, live session, admin tabs |
| `docs/` | [User guide](docs/user-guide/), [FEATURES.md](docs/FEATURES.md), [architecture decisions](docs/decisions/) |
| `BUILD-SPEC.md` | The full build specification and phase gates |

Key design rules:

* **One-way dependency:** OpenDriveAnnotate talks to OpenDriveDB only through its public API (`server/src/opendriveannotate/dbclient.py`).
* **Labels are research data:** they are never hard-deleted, and `annotation_event` is an append-only history.
* **Stable references:** annotations point at OpenDriveDB's deterministic recording and clip IDs, so re-ingesting the dataset never orphans labels.

## Configuration

All server settings are environment variables with the prefix `ODA_` (see [`server/.env.example`](server/.env.example)).

| Variable | Default | Purpose |
|---|---|---|
| `ODA_DATA_DIR` | `~/OpenDriveData/annotate` | Database and logs; keep it **outside** the repository |
| `ODA_DATABASE_URL` | SQLite in `ODA_DATA_DIR` | e.g. `postgresql+psycopg://…` |
| `ODA_DB_API_URL` | `http://127.0.0.1:8100` | OpenDriveDB API |
| `ODA_DB_API_TOKEN` | — | OpenDriveDB service token (secret) |
| `ODA_TOKEN_TTL_HOURS` | `12` | Sign-in session lifetime |
| `ODA_CORS_ORIGINS` | `http://localhost:5173,…` | Allowed browser origins |
| `ODA_WEB_DIST` | — | Serve the built web app from the API port |

## Development

```bash
# server
cd server && python -m pytest -q

# web
cd web && npx tsc --noEmit && npx vitest run && npm run build
```

CI runs both on every push and pull request. Before committing, check that `git status` shows no `.env`, database,
export or media files (they are gitignored, but check anyway).

## Security and data protection

The software is open source; **the research data is not**. Never commit passwords, tokens, `.env` files, databases,
exports, video, telemetry, participant or device IDs, coordinates, or screenshots of real footage. Documentation
screenshots are taken on synthetic data only. See [SECURITY.md](SECURITY.md) for the deployment checklist and how to
report a vulnerability privately.

## Acknowledgements

Developed at the FAU CAKE center under the NSF Industry–University Cooperative Research Centers (IUCRC) program,
as part of *Developing Open-Source Driving Video Datasets*.

## License

Open-source distribution is intended; the license is still being decided (BUILD-SPEC Q8). Until a `LICENSE` file is
added, all rights are reserved by the authors.
