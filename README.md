# OpenDriveAnnotate

Collaborative, keyboard-first annotation of two-camera driving video (road + driver) with trip
telemetry context. Project 2 of the FAU CAKE NSF IUCRC project *Developing Open-Source Driving Video
Datasets*. It reads recordings, clips, telemetry and signed media URLs **only through the OpenDriveDB API**.

What it offers (and why each feature exists: [docs/FEATURES.md](docs/FEATURES.md)):

* Dual synced player across a whole trip (clips as islands, gaps shown), frame stepping at 15 fps
* Events, segments and clip-quality flags from a versioned label schema, with hotkeys, attributes and
  sure/unsure certainty; default schema built for this dataset
* Trip context: OBD/IMU summary, start/end map, data-quality findings, explicit "missing" states
* Autosave with offline queue, undo/redo, optimistic concurrency, full per-annotation history
* Roles, task queue, submit → review (accept/reject), time-anchored comments, time tracking
* Blind mode (participant/device IDs hidden), overlap tasks and an agreement report (event F1, segment IoU, kappa)
* Live review sessions: shared clock, follow-host, presence, chat, optional WebRTC voice
* Export: zip with `annotations.jsonl`, `manifest.json`, `schemas.json` (accepted-only by default)

**User guide (PDF, with screenshots):** [docs/user-guide/OpenDriveAnnotate-User-Guide.pdf](docs/user-guide/OpenDriveAnnotate-User-Guide.pdf)
(source: [user-guide.html](docs/user-guide/user-guide.html); all screenshots use the synthetic dataset). Security rules: [SECURITY.md](SECURITY.md).

## Layout

```text
server/   FastAPI + SQLAlchemy (SQLite dev / PostgreSQL), WebSocket rooms   -> :8200
web/      React 18 + TypeScript + Vite                                      -> :5173 (dev)
docs/     FEATURES.md, decisions/
```

## Run it locally

Prerequisite: an OpenDriveDB API (default http://127.0.0.1:8100) with a token whose subject has a
`media:view` grant (`opendrivedb access grant annotate-service --scope media:view --hours 720`).

```bash
# server
cd server
python -m venv .venv && .venv/Scripts/activate
pip install -e ".[dev]"
cp .env.example .env            # set ODA_DB_API_TOKEN and ODA_DATA_DIR (outside the repo)
opendriveannotate user add tj --role admin
opendriveannotate check         # verifies the OpenDriveDB connection
opendriveannotate serve         # http://127.0.0.1:8200/docs

# web (second terminal)
cd web
npm install
npm run dev                     # http://localhost:5173  (proxies /api and /ws to :8200)
```

Single-port deployment: `npm run build`, then set `ODA_WEB_DIST=../web/dist` and the server serves the app.
Docker: `docker compose up` (PostgreSQL + server; point `ODA_DB_API_URL` at OpenDriveDB). Put TLS in front
before exposing it beyond localhost: the driver camera shows identifiable people.

## Typical workflow

1. Admin creates users and a project (blind on, default schema or a custom one).
2. Admin opens **Recordings**, filters (e.g. case A, a date), selects recordings and creates tasks, round-robin
   over annotators, with e.g. 20 % overlap for agreement.
3. Annotators press **Start next**, label with hotkeys (`H` shows all shortcuts), submit.
4. Reviewers accept or reject with comments; difficult cases are discussed in a live session.
5. **Agreement** shows per-label F1/kappa; **Export** downloads the accepted label set.

## Tests

```bash
cd server && python -m pytest -q
cd web && npx tsc --noEmit && npx vitest run && npm run build
```

## License

Open source; license pending (BUILD-SPEC Q8). No research data is part of this repository.
