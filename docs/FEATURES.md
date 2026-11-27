# OpenDriveAnnotate: features and why they exist

Every feature below comes from something concrete in the collection or in earlier labeling work on it
(see OpenDriveDB `Docs/phase1-findings.md`).

| Data fact | Feature |
|---|---|
| Two cameras per moment (road + driver), separate files, 15 fps | **Dual synced player**: side-by-side, road-large + driver picture-in-picture, or swap; the driver video follows the road video within one frame; frame stepping at 1/15 s |
| A trip has several ~1.5 min clips with gaps between them; clip offsets can be negative (recording starts a few seconds before the trip) | **Recording timeline** over the whole trip: clips as islands, gaps hatched as "no video", playback jumps to the next clip, `[`/`]` clip navigation; annotations stored on the trip timeline **and** clip-local time |
| Telemetry is a per-trip summary (endpoints, OBD and IMU stats), often partial (coolant 16 %, IMU 77 %) | **Trip context panel**: duration, distance, average-speed proxy, local start/end times, OBD/IMU table, start/end map; every missing signal says so ("No OBD for this trip"), never 0 |
| Video-only sessions (no matching trip), statistical participant↔device links | Explicit **"no telemetry matched"** state; device link evidence visible to admins only |
| Older drivers, naturalistic driving: intersections, signals, speed choices | **Default schema, road events**: stop sign (full/rolling/no stop), traffic light (phase, action), hard brake, lane change (signal), turns, near-miss/conflict, pedestrians/cyclists |
| Driver camera: passengers (3–84 % of frames per driver), sunglasses (66–97 %), phone, glances | **Driver events/segments**: phone use, long glance away (target), drowsiness signs, eating, adjusting controls; segments for passenger present (seat), sunglasses, talking, **non-participant driving** |
| Road context matters for comparisons | **Context segments**: highway, arterial, residential, parking, night, rain, glare, stop-and-go |
| Known data problems: one driver's cameras swapped, RTC-reset dates, frozen/corrupt clips | **Clip quality flags**: cameras swapped, view obstructed, video corrupt, on-screen time disagrees, vehicle parked; flags feed back to OpenDriveDB findings review |
| About 20 % of earlier passenger labels were "can't tell"; most disagreement was firm vs unsure | **Certainty on every label** (sure/unsure, `U` key) and `cant_tell` enum options; agreement stats keep unsure separate |
| Labels go into papers | **Nothing is hard-deleted**: soft delete + restore, append-only history per annotation, schema versions frozen per task, export manifest with schema and tool versions |
| Labelers must not be biased by knowing who drives (MCI vs non-MCI groups) | **Blind mode** (default on): participant IDs, device IDs and trip IDs replaced by task aliases for non-admins, including in exports |
| Inter-rater reliability is required (kappa reported before) | **Overlap tasks** (a share of recordings goes to a second annotator) and an **Agreement** page: event F1 with time tolerance, segment IoU and 1-s Cohen's kappa |
| Distributed teams review together | **Live sessions**: WebSocket room with an authoritative clock, follow-host sync with drift correction, presence playheads on the timeline, chat with time links, live annotation updates, optional WebRTC voice |
| Teams of annotators and reviewers | Roles (annotator / reviewer / admin), task queue ("start next"), submit with required-attribute checks, accept/reject with comments, time-anchored comments, per-annotator stats and time spent |
| Large footage on a slow network share | Media is remuxed by OpenDriveDB on demand, signed URLs refreshed automatically, next clip preloaded |
| Flaky Wi-Fi in labs | Autosave with an offline queue and idempotent client IDs; optimistic concurrency (`rev`) so two people never silently overwrite each other |
| Location privacy | The trip map has no basemap by default (no participant locations sent to tile servers); a tile style can be configured for approved deployments |
