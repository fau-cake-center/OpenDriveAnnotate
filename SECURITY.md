# Security

OpenDriveAnnotate is open source; the data it is used on is **not**. Driver-facing video shows identifiable
people and trip endpoints can reveal homes.

## What must never be committed

* Passwords, API tokens, signing keys, `.env` files (only `.env.example` with placeholders is tracked)
* Databases (`*.sqlite`), exports (`*.zip`), video (`*.mp4`, `*.asf`), telemetry (`*.parquet`)
* Participant IDs, device IDs, coordinates, addresses, frames or screenshots of real recordings
  (documentation screenshots are taken on the synthetic dataset only)

## Deployment checklist

* Generate every secret locally (`python -c "import secrets; print(secrets.token_urlsafe(32))"`); there are no
  built-in defaults.
* The server binds to `127.0.0.1` by default. Put TLS (reverse proxy) in front before exposing it to a network.
* Give the OpenDriveDB service token only the `media:view` scope, with an expiry (`--hours`).
* Keep blind mode on for annotation projects unless the protocol says otherwise.
* Disable accounts of people who leave the team (Admin → Users); history is kept, access is not.

## Reporting a vulnerability

Do not open a public issue. Contact the maintainers privately through the FAU CAKE center; include steps to
reproduce. Do not include research data in the report.
