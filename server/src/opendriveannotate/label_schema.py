"""Label schema format, validation and the default template.

The default template is built for what this collection contains: a road-facing and a driver-facing
camera (1280x720, 15 fps), trip-level OBD/IMU summaries, older drivers in naturalistic driving, frequent
passengers and sunglasses, and known data-quality problems (swapped cameras, RTC-reset dates, stubs).

Schema JSON::

    {
      "events":   [ LabelDef ],   # instants (hotkey drops one at the playhead)
      "segments": [ LabelDef ],   # time ranges (hold hotkey, or press twice)
      "flags":    [ LabelDef ]    # clip-level quality flags (apply to the clip under the playhead)
    }
    LabelDef = {key, name, camera: road|driver|both, hotkey?, color?, description?,
                attributes: [{key, name, type: enum|bool|text|number, options?, required?}]}
"""
from __future__ import annotations

import copy
import re

KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
CAMERAS = {"road", "driver", "both"}
ATTR_TYPES = {"enum", "bool", "text", "number"}


def _e(key, name, camera, hotkey=None, color=None, description="", attributes=None):
    d = {"key": key, "name": name, "camera": camera, "description": description, "attributes": attributes or []}
    if hotkey:
        d["hotkey"] = hotkey
    if color:
        d["color"] = color
    return d


def _enum(key, name, options, required=False):
    return {"key": key, "name": name, "type": "enum", "options": options, "required": required}


DEFAULT_SCHEMA: dict = {
    "events": [
        _e("stop_sign", "Stop sign", "road", "s", "#e5484d",
           "Vehicle reaches a stop sign. Mark the moment the vehicle is closest to the stop line.",
           [_enum("compliance", "Compliance", ["full_stop", "rolling_stop", "no_stop", "cant_tell"], True)]),
        _e("traffic_light", "Traffic light", "road", "t", "#f5a524",
           "Vehicle passes or stops at a signalised intersection.",
           [_enum("phase", "Signal phase", ["green", "yellow", "red", "cant_tell"], True),
            _enum("action", "Action", ["proceeds", "stops", "turns_on_red"])]),
        _e("hard_brake", "Hard brake", "road", "b", "#d6409f",
           "Visibly abrupt deceleration (scene pitches, objects lurch).",
           [_enum("cause", "Cause", ["lead_vehicle", "signal", "pedestrian", "animal", "unknown"])]),
        _e("lane_change", "Lane change", "road", "d", "#3e63dd", "",
           [_enum("direction", "Direction", ["left", "right"], True),
            _enum("signal", "Turn signal visible", ["yes", "no", "cant_tell"])]),
        _e("turn", "Turn at intersection", "road", "u", "#0090ff", "",
           [_enum("direction", "Direction", ["left", "right", "u_turn"], True),
            _enum("protected", "Protected", ["yes", "no", "cant_tell"])]),
        _e("conflict", "Near miss / conflict", "road", "x", "#e54d2e",
           "Another road user forces an evasive action or comes unusually close.",
           [_enum("with", "With", ["vehicle", "pedestrian", "cyclist", "object", "other"], True),
            _enum("severity", "Severity", ["minor", "moderate", "severe"])]),
        _e("vru", "Pedestrian / cyclist nearby", "road", "p", "#30a46c"),
        _e("phone_use", "Phone use", "driver", "f", "#8e4ec6", "",
           [_enum("mode", "Mode", ["handheld_talk", "handheld_text", "hands_free", "cant_tell"])]),
        _e("glance_away", "Long glance away (>2 s)", "driver", "g", "#ab4aba",
           "Eyes/head off the forward road for more than about 2 s.",
           [_enum("target", "Target", ["mirror", "infotainment", "passenger", "outside_side", "other",
                                       "cant_tell"])]),
        _e("drowsy", "Drowsiness sign", "driver", "z", "#6e56cf", "",
           [_enum("sign", "Sign", ["yawn", "eyes_closed", "head_nod"])]),
        _e("eat_drink", "Eating / drinking", "driver", "e", "#12a594"),
        _e("adjust_controls", "Adjusting controls", "driver", "a", "#7c66dc"),
    ],
    "segments": [
        _e("highway", "Highway", "road", "1", "#0091ff"),
        _e("arterial", "Arterial / urban", "road", "2", "#46a758"),
        _e("residential", "Residential", "road", "3", "#ffb224"),
        _e("parking", "Parking lot", "road", "4", "#978365"),
        _e("night", "Night / dark", "road", "5", "#3a3f63"),
        _e("rain", "Rain / wet road", "road", "6", "#5eb1ef"),
        _e("glare", "Sun glare", "road", "7", "#f7ce00"),
        _e("congestion", "Stop-and-go traffic", "road", "8", "#e54d2e"),
        _e("passenger", "Passenger present", "driver", "q", "#ad7f58",
           "Any passenger visible in the driver-camera view.",
           [_enum("seat", "Seat", ["front", "rear", "both", "cant_tell"])]),
        _e("sunglasses", "Driver wears sunglasses", "driver", "w", "#5b5bd6"),
        _e("talking", "Driver talking", "driver", "r", "#e93d82"),
        _e("other_driver", "Non-participant driving", "driver", "o", "#cd2b31",
           "Someone other than the enrolled participant appears to be driving."),
    ],
    "flags": [
        _e("camera_swapped", "Cameras swapped", "both", None, "#cd2b31",
           "Road footage appears in the driver slot or the other way round."),
        _e("view_obstructed", "View obstructed", "both", None, "#f76b15",
           "", [_enum("camera", "Which camera", ["road", "driver", "both"], True)]),
        _e("video_corrupt", "Video corrupt / frozen", "both", None, "#e5484d"),
        _e("timestamp_wrong", "On-screen time disagrees", "both", None, "#ffb224",
           "Burned-in clock clearly differs from the indexed time (e.g. RTC reset)."),
        _e("not_driving", "Vehicle parked / not driving", "both", None, "#8d8d8d"),
    ],
}


class SchemaError(ValueError):
    pass


def default_schema() -> dict:
    return copy.deepcopy(DEFAULT_SCHEMA)


def validate_schema(defn: dict) -> dict:
    if not isinstance(defn, dict):
        raise SchemaError("schema must be an object")
    keys, hotkeys = set(), {}
    out = {}
    for group in ("events", "segments", "flags"):
        items = defn.get(group, [])
        if not isinstance(items, list):
            raise SchemaError(f"{group} must be a list")
        clean = []
        for it in items:
            k = it.get("key", "")
            if not KEY_RE.match(k):
                raise SchemaError(f"invalid key {k!r}")
            if k in keys:
                raise SchemaError(f"duplicate key {k!r}")
            keys.add(k)
            if it.get("camera", "both") not in CAMERAS:
                raise SchemaError(f"{k}: camera must be road|driver|both")
            hk = it.get("hotkey")
            if hk:
                if len(hk) != 1 or not hk.isalnum():
                    raise SchemaError(f"{k}: hotkey must be one letter or digit")
                hk = hk.lower()
                if hk in hotkeys:
                    raise SchemaError(f"hotkey {hk!r} used by {hotkeys[hk]} and {k}")
                if hk in RESERVED_KEYS:
                    raise SchemaError(f"hotkey {hk!r} is reserved for playback")
                hotkeys[hk] = k
            akeys = set()
            for a in it.get("attributes", []):
                if not KEY_RE.match(a.get("key", "")) or a["key"] in akeys:
                    raise SchemaError(f"{k}: bad or duplicate attribute key {a.get('key')!r}")
                akeys.add(a["key"])
                if a.get("type") not in ATTR_TYPES:
                    raise SchemaError(f"{k}.{a['key']}: type must be one of {sorted(ATTR_TYPES)}")
                if a["type"] == "enum" and not a.get("options"):
                    raise SchemaError(f"{k}.{a['key']}: enum needs options")
            clean.append({**it, "camera": it.get("camera", "both"), "attributes": it.get("attributes", [])})
        out[group] = clean
    return out


# j/k/l shuttle, space play, arrows frame-step, [ ] clips, , . frames, h help, m mark, n/? reserved
RESERVED_KEYS = {"j", "k", "l", "h", "m", "n", "c", "v", "i", "y"}


def find_label(defn: dict, kind: str, label: str) -> dict | None:
    group = {"event": "events", "segment": "segments", "flag": "flags"}.get(kind)
    if group is None:
        return None
    return next((x for x in defn.get(group, []) if x["key"] == label), None)


def validate_annotation(defn: dict, kind: str, label: str, attributes: dict, t_start: float,
                        t_end: float | None) -> None:
    ld = find_label(defn, kind, label)
    if ld is None:
        raise SchemaError(f"label {label!r} is not a {kind} in this schema")
    if kind == "segment":
        if t_end is None or t_end <= t_start:
            raise SchemaError("segment needs t_end_s > t_start_s")
    elif t_end is not None and kind == "event":
        raise SchemaError("events are instants (t_end_s must be null)")
    adefs = {a["key"]: a for a in ld.get("attributes", [])}
    for k, v in (attributes or {}).items():
        a = adefs.get(k)
        if a is None:
            raise SchemaError(f"unknown attribute {k!r} for {label}")
        if v in (None, ""):
            continue
        if a["type"] == "enum" and v not in a["options"]:
            raise SchemaError(f"{label}.{k}: {v!r} not in {a['options']}")
        if a["type"] == "bool" and not isinstance(v, bool):
            raise SchemaError(f"{label}.{k}: expected boolean")
        if a["type"] == "number" and not isinstance(v, (int, float)):
            raise SchemaError(f"{label}.{k}: expected number")
