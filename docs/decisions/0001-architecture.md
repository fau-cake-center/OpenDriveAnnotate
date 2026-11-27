# ADR 0001: Architecture of OpenDriveAnnotate

Status: accepted (dev), 2026-11-27

* Separate repository and database from OpenDriveDB (D01). References to recordings/clips are strings;
  the server calls OpenDriveDB with a service token and hands the browser short-lived signed media URLs.
* Server: FastAPI + SQLAlchemy 2, SQLite by default (laptop/lab), PostgreSQL via `ODA_DATABASE_URL`.
* Auth: local accounts (PBKDF2, hashed bearer tokens) behind one `current_user` dependency so FAU SSO
  (Q4) can replace it without touching handlers.
* Time base: seconds on the OpenDriveDB recording timeline (0 = trip start) plus clip id + clip-local time.
* Research-data rules: soft delete only, append-only `annotation_event`, schema version frozen per task
  (explicit upgrade), optimistic concurrency with `rev`.
* Realtime: single-process WebSocket rooms with an authoritative clock; WebRTC only for optional voice
  (signaling relayed over the same socket). Multi-instance needs Redis pub/sub behind `RoomManager.publish`.
* Frontend: React 18 + TS + Vite 5 with hand-written CSS. Deviation from BUILD-SPEC §4 (Tailwind/Radix):
  the lab machines run Node 18, which current Tailwind does not support; revisit when Node ≥ 20.
* Map: MapLibre without a basemap by default so participant locations are never sent to tile servers.
