# Working on OpenDriveAnnotate

Follow BUILD-SPEC.md (§9). Work one phase at a time; stop at 🛑 gates.

- Talk to OpenDriveDB only through its public API (`server/src/opendriveannotate/dbclient.py`).
- Labels are research data: never hard-delete annotations or rewrite history (`annotation_event` is append-only).
- Blind mode must never leak participant IDs, device callnames or trip IDs to non-admin users.
- No research data, screenshots of real footage, participant IDs or coordinates in Git; tests use fakes.
- Before committing: `cd server && python -m pytest -q`; `cd web && npx tsc --noEmit && npx vitest run && npm run build`.
