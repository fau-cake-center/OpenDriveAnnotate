# OpenDriveAnnotate — web app

React 18 + TypeScript + Vite 5 front end for the OpenDriveAnnotate server (`../server`). It talks only to
the annotate server (`/api`, `/ws`); the server talks to OpenDriveDB. Signed media URLs returned by
OpenDriveDB are loaded directly by the `<video>` elements.

## Develop

```bash
npm install
npm run dev            # http://localhost:5173, proxies /api and /ws to http://127.0.0.1:8200
# another annotate server:  ODA_SERVER=http://host:port npm run dev
```

Start the annotate server first (`opendriveannotate serve`, port 8200) and create a user
(`opendriveannotate user add <name> --role admin`).

## Check and build

```bash
npx tsc --noEmit       # strict type check
npx vitest run         # unit tests for timeline math, drift correction, undo stack, save queue
npm run build          # -> dist/ (serve it with ODA_WEB_DIST=…/web/dist on the annotate server, single port)
```

## Environment (optional, `.env.local`)

| Variable | Default | Meaning |
|---|---|---|
| `VITE_MAP_STYLE` | empty | MapLibre style URL for the trip map. Empty = offline SVG plot with **no basemap**, so participant locations are never sent to a third-party tile server. Only set an approved tile server. |
| `VITE_ICE_SERVERS` | empty | JSON array of `RTCIceServer` for live-session voice. Empty = host candidates only (same LAN/VPN). |

## Layout

```
src/api/        typed client + types mirroring the server
src/lib/        pure logic: timeline math, drift correction, undo stack, formatting (unit-tested)
src/player/     usePlayer (dual synced video across clip islands), DualPlayer
src/annotate/   Timeline, Palette/Inspector/List, TripPanel, schema editor, autosave queue, annotation store
src/map/        TripMap (SVG by default, MapLibre if configured)
src/review/     submit/review actions, comments, stats/agreement/export tabs
src/session/    live session (WebSocket clock sync, presence, chat) and optional WebRTC voice
src/pages/      login, projects, project tabs, workspace
```

## Workspace shortcuts

| Key | Action |
|---|---|
| Space | play / pause |
| K · L · J | pause · play (press again for 2×/4×) · slow down or back 5 s |
| ← / → or , / . | one frame (1/15 s); with Shift: one second |
| [ / ] | previous / next clip · Home / End: start / end |
| event hotkey | drop an event at the playhead |
| segment hotkey | press to start, press again to end — or hold and release |
| flag hotkey / palette | flag the clip under the playhead |
| U | toggle sure / unsure on the selection |
| Del | delete selection (soft delete; Ctrl+Z restores) |
| Tab / Shift+Tab | next / previous label |
| Ctrl+Z / Ctrl+Shift+Z | undo / redo |
| C | comment at the playhead |
| V · I | cycle layout (side-by-side / picture-in-picture / single) · swap main camera |
| H or ? | shortcut help · Esc: cancel open segment / deselect |

Shortcuts are ignored while typing in a field. On the timeline: wheel = zoom, Shift+wheel = pan, drag event
markers and segment bodies/edges to edit, click a clip or the ruler to seek.

## Behaviour worth knowing

- **Recording timeline**: 0 = trip start (or first clip of a video-only session). Clips sit at their
  `offset_s` (may be negative); gaps have no video and are skipped while playing. Every label stores both the
  recording time and `clip_id` + `clip_t_s`.
- **Autosave**: changes are applied immediately and saved in order. Creates use client UUIDs, so a replay is
  idempotent; when the server is unreachable the queue is kept in `localStorage` and retried (status in the
  task bar). A 409 (someone else edited the label) reloads that label and shows a notice.
- **Live session**: the server owns the playback clock; followers correct drift by nudging the playback rate
  (±5 % for 0.15–0.5 s) or seeking (> 0.5 s). Navigating yourself stops following the host.
- **Blind mode**: participant/device IDs are removed by the server; the UI shows the task alias.
- Missing telemetry is shown as an explicit state ("no OBD for this trip", "no telemetry matched"), never as 0.
