"""Server tests against a fake OpenDriveDB (httpx MockTransport). Synthetic data only."""
import httpx
import pytest
from fastapi.testclient import TestClient

from opendriveannotate import auth
from opendriveannotate.agreement import compare
from opendriveannotate.app import create_app
from opendriveannotate.config import Settings
from opendriveannotate.db import session_for
from opendriveannotate.dbclient import OpenDriveDBClient
from opendriveannotate.label_schema import SchemaError, default_schema, validate_schema

REC = {
    "id": "rec-1", "external_key": "trip:SYNTMU1:1", "kind": "trip", "participant_ref": "SYN001",
    "device_callname": "SYNTMU1", "trip_id": 1, "local_date": "2024-01-10", "duration_s": 600.0,
    "gps_status": "summary_only", "obd_status": "summary_only", "imu_status": "not_found", "case_code": "A",
    "clip_count": 1, "places": {"start_city": "Synthville"},
    "clips": [{"id": "clip-1", "clip_key": "SYN001/2024-01-10/T090000", "participant_ref": "SYN001",
               "offset_s": 5.0, "duration_s": 60.0, "cameras": ["driver", "road"], "assets": []}],
    "findings": [],
}


def fake_db(request: httpx.Request) -> httpx.Response:
    p = request.url.path
    if p == "/health":
        return httpx.Response(200, json={"status": "ok"})
    if p == "/api/v1/stats":
        return httpx.Response(200, json={"recordings": 1})
    if p == "/api/v1/recordings":
        return httpx.Response(200, json={"items": [{k: v for k, v in REC.items() if k not in ("clips", "findings")}],
                                         "next_cursor": None, "total": 1})
    if p == "/api/v1/recordings/rec-1":
        return httpx.Response(200, json=REC)
    if p == "/api/v1/recordings/rec-1/telemetry":
        return httpx.Response(200, json={"recording_id": "rec-1", "gps_status": "summary_only",
                                         "obd_status": "summary_only", "imu_status": "not_found",
                                         "summary": {"trip_id": 1, "device_callname": "SYNTMU1", "sensors": {}},
                                         "note": "x"})
    if p.startswith("/api/v1/clips/clip-1/media/"):
        return httpx.Response(200, json={"url": "http://db/media/x.mp4?sig=1", "expires_at": 1, "camera": "road",
                                         "duration_s": 60})
    return httpx.Response(404, json={"detail": "nope"})


@pytest.fixture
def client(tmp_path):
    s = Settings(data_dir=tmp_path, database_url=f"sqlite:///{(tmp_path / 'a.sqlite').as_posix()}", _env_file=None)
    api = OpenDriveDBClient("http://db", "tok", transport=httpx.MockTransport(fake_db))
    app = create_app(s, api)
    db = session_for(app.state.db_url)
    auth.create_user(db, "admin", "admin-pass-1", "admin")
    auth.create_user(db, "ann1", "ann1-pass-1", "annotator")
    auth.create_user(db, "ann2", "ann2-pass-1", "annotator")
    auth.create_user(db, "rev", "rev-pass-11", "reviewer")
    with TestClient(app) as c:
        yield c


def login(c, name, pw):
    tok = c.post("/api/auth/login", json={"name": name, "password": pw}).json()["token"]
    return {"Authorization": f"Bearer {tok}"}


def test_full_workflow(client):
    c = client
    assert c.get("/api/me").status_code == 401
    assert c.post("/api/auth/login", json={"name": "admin", "password": "wrong"}).status_code == 401
    A = login(c, "admin", "admin-pass-1")
    users = {u["name"]: u["id"] for u in c.get("/api/users", headers=A).json()}
    p = c.post("/api/projects", headers=A, json={"name": "Pilot", "member_ids": list(users.values())}).json()
    assert p["schema_version"] == 1
    r = c.post(f"/api/projects/{p['id']}/tasks", headers=A,
               json={"recording_ids": ["rec-1"], "assignees": ["ann1", "ann2"], "overlap_fraction": 1.0}).json()
    assert r["created"] == 2
    t1 = next(t for t in r["tasks"] if t["overlap_of"] is None)
    t2 = next(t for t in r["tasks"] if t["overlap_of"])

    N1, N2, R = login(c, "ann1", "ann1-pass-1"), login(c, "ann2", "ann2-pass-1"), login(c, "rev", "rev-pass-11")
    # blind mode hides the participant from annotators
    d = c.get(f"/api/tasks/{t1['id']}", headers=N1).json()
    assert d["recording"]["participant_ref"].startswith("R-") and "device_callname" not in d["recording"]
    assert "trip_id" not in d["telemetry"]["summary"]
    assert c.get(f"/api/tasks/{t1['id']}", headers=N2).status_code == 403  # not assigned to ann2

    ev = {"kind": "event", "label": "stop_sign", "t_start_s": 12.0, "clip_id": "clip-1", "clip_t_s": 7.0,
          "attributes": {"compliance": "rolling_stop"}}
    a = c.post(f"/api/tasks/{t1['id']}/annotations", headers=N1, json=ev).json()
    assert a["camera"] == "road" and a["rev"] == 1
    # schema validation
    bad = c.post(f"/api/tasks/{t1['id']}/annotations", headers=N1, json={**ev, "attributes": {"compliance": "x"}})
    assert bad.status_code == 422
    assert c.post(f"/api/tasks/{t1['id']}/annotations", headers=N1,
                  json={"kind": "segment", "label": "night", "t_start_s": 5, "t_end_s": 2}).status_code == 422
    seg = c.post(f"/api/tasks/{t1['id']}/annotations", headers=N1,
                 json={"kind": "segment", "label": "passenger", "t_start_s": 0, "t_end_s": 300}).json()
    # optimistic concurrency
    assert c.patch(f"/api/annotations/{a['id']}", headers=N1, json={"rev": 99, "note": "x"}).status_code == 409
    a2 = c.patch(f"/api/annotations/{a['id']}", headers=N1, json={"rev": 1, "t_start_s": 12.5}).json()
    assert a2["rev"] == 2
    # idempotent offline replay
    cid = "11111111-1111-1111-1111-111111111111"
    x1 = c.post(f"/api/tasks/{t1['id']}/annotations", headers=N1, json={**ev, "id": cid, "t_start_s": 40}).json()
    x2 = c.post(f"/api/tasks/{t1['id']}/annotations", headers=N1, json={**ev, "id": cid, "t_start_s": 40}).json()
    assert x1["id"] == x2["id"] == cid
    c.delete(f"/api/annotations/{cid}", headers=N1)
    hist = c.get(f"/api/annotations/{cid}/history", headers=N1).json()
    assert [h["action"] for h in hist] == ["create", "delete"]
    assert len(c.get(f"/api/tasks/{t1['id']}/annotations?include_deleted=true", headers=N1).json()) == 3

    # media goes through task membership
    assert c.get(f"/api/tasks/{t1['id']}/media/clip-1/road", headers=N1).json()["url"].startswith("http://db")
    assert c.get(f"/api/tasks/{t1['id']}/media/other/road", headers=N1).status_code == 404

    # submit needs required attributes; then reviewer accepts
    c.post(f"/api/tasks/{t2['id']}/annotations", headers=N2,
           json={"kind": "event", "label": "stop_sign", "t_start_s": 12.8})
    sub2 = c.post(f"/api/tasks/{t2['id']}/submit", headers=N2)
    assert sub2.status_code == 409 and sub2.json()["detail"]["problems"][0]["missing"] == "compliance"
    aid = c.get(f"/api/tasks/{t2['id']}/annotations", headers=N2).json()[0]["id"]
    c.patch(f"/api/annotations/{aid}", headers=N2, json={"rev": 1, "attributes": {"compliance": "full_stop"}})
    c.post(f"/api/tasks/{t2['id']}/annotations", headers=N2,
           json={"kind": "segment", "label": "passenger", "t_start_s": 0, "t_end_s": 240})
    assert c.post(f"/api/tasks/{t2['id']}/submit", headers=N2).status_code == 200
    assert c.post(f"/api/tasks/{t1['id']}/submit", headers=N1).json()["status"] == "submitted"
    assert c.post(f"/api/tasks/{t1['id']}/review", headers=N1, json={"decision": "accept"}).status_code == 403
    assert c.post(f"/api/tasks/{t1['id']}/review", headers=R, json={"decision": "accept"}).json()["status"] == "accepted"
    # accepted tasks are locked for annotators
    assert c.patch(f"/api/annotations/{seg['id']}", headers=N1, json={"rev": 1, "note": "late"}).status_code == 403

    ag = c.get(f"/api/projects/{p['id']}/agreement", headers=R).json()
    assert ag["pairs"][0]["result"]["events"]["stop_sign"]["matched"] == 1
    assert ag["pairs"][0]["result"]["segments"]["passenger"]["iou"] == 0.8

    st = c.get(f"/api/projects/{p['id']}/stats", headers=A).json()
    assert st["by_status"] == {"accepted": 1, "submitted": 1}
    ex = c.get(f"/api/projects/{p['id']}/export?accepted_only=true", headers=R)
    assert ex.status_code == 200 and ex.headers["content-type"] == "application/zip"
    import io
    import json
    import zipfile
    z = zipfile.ZipFile(io.BytesIO(ex.content))
    lines = z.read("annotations.jsonl").decode().strip().splitlines()
    assert len(lines) == 2 and all("participant_ref" not in json.loads(x) for x in lines)
    assert json.loads(z.read("manifest.json"))["annotations"] == 2


def test_realtime_room_sync(client):
    c = client
    A = login(c, "admin", "admin-pass-1")
    users = {u["name"]: u["id"] for u in c.get("/api/users", headers=A).json()}
    p = c.post("/api/projects", headers=A, json={"name": "Live", "member_ids": list(users.values())}).json()
    t = c.post(f"/api/projects/{p['id']}/tasks", headers=A, json={"recording_ids": ["rec-1"],
                                                                   "assignees": ["ann1"]}).json()["tasks"][0]
    tokA = A["Authorization"].split()[1]
    tokN = login(c, "ann1", "ann1-pass-1")["Authorization"].split()[1]
    with c.websocket_connect(f"/ws/tasks/{t['id']}?token={tokA}") as host, \
            c.websocket_connect(f"/ws/tasks/{t['id']}?token={tokN}") as guest:
        w = host.receive_json()
        assert w["type"] == "welcome" and w["host"] == w["conn_id"]
        g = guest.receive_json()
        assert g["type"] == "welcome" and len(g["members"]) == 2
        assert host.receive_json()["type"] == "joined"
        guest.send_json({"type": "control", "action": "play", "t": 3})
        assert guest.receive_json()["type"] == "error"
        host.send_json({"type": "control", "action": "seek", "t": 42.5})
        assert host.receive_json()["state"]["t"] == 42.5
        assert guest.receive_json()["state"]["t"] == 42.5
        guest.send_json({"type": "ping", "c": 1})
        assert guest.receive_json()["type"] == "pong"
        # annotation made over REST reaches the room
        c.post(f"/api/tasks/{t['id']}/annotations", headers=login(c, "ann1", "ann1-pass-1"),
               json={"kind": "segment", "label": "night", "t_start_s": 1, "t_end_s": 2})
        assert host.receive_json()["type"] == "annotation"
    with pytest.raises(Exception):
        with c.websocket_connect(f"/ws/tasks/{t['id']}?token=bad") as ws:
            ws.receive_json()


def test_schema_validation():
    validate_schema(default_schema())
    bad = default_schema()
    bad["events"][1]["hotkey"] = bad["events"][0]["hotkey"]
    with pytest.raises(SchemaError):
        validate_schema(bad)
    with pytest.raises(SchemaError):
        validate_schema({"events": [{"key": "x", "name": "X", "hotkey": "j"}]})


def test_agreement_math():
    a = [{"kind": "event", "label": "e", "t_start_s": 1.0}, {"kind": "event", "label": "e", "t_start_s": 10.0},
         {"kind": "segment", "label": "s", "t_start_s": 0, "t_end_s": 10},
         {"kind": "event", "label": "e", "t_start_s": 30.0, "certainty": "unsure"}]
    b = [{"kind": "event", "label": "e", "t_start_s": 1.4}, {"kind": "event", "label": "e", "t_start_s": 20.0},
         {"kind": "segment", "label": "s", "t_start_s": 5, "t_end_s": 10}]
    r = compare(a, b, 20, tolerance_s=1.0)
    assert r["events"]["e"] == {"a": 2, "b": 2, "matched": 1, "only_a": 1, "only_b": 1, "f1": 0.5,
                                "mean_offset_s": 0.4}
    assert r["segments"]["s"]["iou"] == 0.5
    assert r["unsure"] == {"a": 1, "b": 0}
