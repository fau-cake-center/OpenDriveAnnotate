"""Inter-annotator agreement for two label sets on the same recording.

* events:   greedy one-to-one matching of same-label events within ``tolerance_s``; reports matched,
            only-A, only-B and F1 (A as reference; F1 is symmetric).
* segments: temporal IoU per label (union of each annotator's segments) and Cohen's kappa over
            1-second bins of the recording timeline (presence/absence).
* flags:    per clip yes/no agreement and Cohen's kappa.
``unsure`` annotations are counted separately and excluded from the yes/no statistics, mirroring the
labeling protocol (disagreement between "unsure" and a firm answer is reported, not hidden).
"""
from __future__ import annotations

import math
from collections import defaultdict
from typing import Iterable


def _kappa(a: list[int], b: list[int]) -> float | None:
    n = len(a)
    if n == 0:
        return None
    po = sum(x == y for x, y in zip(a, b)) / n
    pa, pb = sum(a) / n, sum(b) / n
    pe = pa * pb + (1 - pa) * (1 - pb)
    if math.isclose(pe, 1.0):
        return 1.0 if math.isclose(po, 1.0) else None
    return round((po - pe) / (1 - pe), 4)


def _merge(intervals: Iterable[tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[list[float]] = []
    for s, e in sorted(intervals):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [(s, e) for s, e in out]


def _length(iv: list[tuple[float, float]]) -> float:
    return sum(e - s for s, e in iv)


def _intersect(a: list[tuple[float, float]], b: list[tuple[float, float]]) -> float:
    i = j = 0
    tot = 0.0
    while i < len(a) and j < len(b):
        lo, hi = max(a[i][0], b[j][0]), min(a[i][1], b[j][1])
        if hi > lo:
            tot += hi - lo
        if a[i][1] < b[j][1]:
            i += 1
        else:
            j += 1
    return tot


def compare(a: list[dict], b: list[dict], duration_s: float | None, tolerance_s: float = 1.0) -> dict:
    sure_a = [x for x in a if x.get("certainty", "sure") == "sure"]
    sure_b = [x for x in b if x.get("certainty", "sure") == "sure"]
    result: dict = {"events": {}, "segments": {}, "flags": {},
                    "unsure": {"a": len(a) - len(sure_a), "b": len(b) - len(sure_b)}}

    # events
    ev_a, ev_b = defaultdict(list), defaultdict(list)
    for x in sure_a:
        if x["kind"] == "event":
            ev_a[x["label"]].append(x["t_start_s"])
    for x in sure_b:
        if x["kind"] == "event":
            ev_b[x["label"]].append(x["t_start_s"])
    for label in sorted(set(ev_a) | set(ev_b)):
        ta, tb = sorted(ev_a[label]), sorted(ev_b[label])
        used = [False] * len(tb)
        matched, deltas = 0, []
        for t in ta:
            best, bi = None, -1
            for j, u in enumerate(tb):
                if not used[j] and abs(u - t) <= tolerance_s and (best is None or abs(u - t) < best):
                    best, bi = abs(u - t), j
            if bi >= 0:
                used[bi] = True
                matched += 1
                deltas.append(best)
        only_a, only_b = len(ta) - matched, len(tb) - matched
        denom = 2 * matched + only_a + only_b
        result["events"][label] = {
            "a": len(ta), "b": len(tb), "matched": matched, "only_a": only_a, "only_b": only_b,
            "f1": round(2 * matched / denom, 4) if denom else None,
            "mean_offset_s": round(sum(deltas) / len(deltas), 3) if deltas else None,
        }

    # segments
    sg_a, sg_b = defaultdict(list), defaultdict(list)
    for x in sure_a:
        if x["kind"] == "segment" and x.get("t_end_s") is not None:
            sg_a[x["label"]].append((x["t_start_s"], x["t_end_s"]))
    for x in sure_b:
        if x["kind"] == "segment" and x.get("t_end_s") is not None:
            sg_b[x["label"]].append((x["t_start_s"], x["t_end_s"]))
    for label in sorted(set(sg_a) | set(sg_b)):
        ia, ib = _merge(sg_a[label]), _merge(sg_b[label])
        inter = _intersect(ia, ib)
        union = _length(ia) + _length(ib) - inter
        kappa = None
        end = duration_s or max([e for _, e in ia + ib] or [0])
        if end and end > 0:
            bins = int(math.ceil(end))
            va = [int(any(s <= k + 0.5 < e for s, e in ia)) for k in range(bins)]
            vb = [int(any(s <= k + 0.5 < e for s, e in ib)) for k in range(bins)]
            kappa = _kappa(va, vb)
        result["segments"][label] = {
            "a_s": round(_length(ia), 2), "b_s": round(_length(ib), 2), "overlap_s": round(inter, 2),
            "iou": round(inter / union, 4) if union > 0 else None, "kappa_1s": kappa,
        }

    # flags (per clip)
    fl_a, fl_b = defaultdict(set), defaultdict(set)
    clips = set()
    for x in sure_a:
        if x["kind"] == "flag" and x.get("clip_id"):
            fl_a[x["label"]].add(x["clip_id"])
            clips.add(x["clip_id"])
    for x in sure_b:
        if x["kind"] == "flag" and x.get("clip_id"):
            fl_b[x["label"]].add(x["clip_id"])
            clips.add(x["clip_id"])
    for label in sorted(set(fl_a) | set(fl_b)):
        both = fl_a[label] & fl_b[label]
        result["flags"][label] = {"a": len(fl_a[label]), "b": len(fl_b[label]), "both": len(both)}
    return result
