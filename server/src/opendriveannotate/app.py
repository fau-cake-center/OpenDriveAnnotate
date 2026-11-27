"""OpenDriveAnnotate API. (No ``from __future__ import annotations``: FastAPI resolves the aliases below.)"""
import datetime as dt
import io
import json
import random
import time
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Annotated, Any, Iterator, Literal

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import __version__, auth
from .agreement import compare
from .config import Settings, get_settings
from .db import session_for
from .dbclient import DBUnavailable, OpenDriveDBClient
from .label_schema import SchemaError, default_schema, find_label, validate_annotation, validate_schema
from .models import (
    Annotation, AnnotationEvent, Comment, LabelSchema, Project, ProjectMember, Review, Task, User,
)
from .realtime import manager

router = APIRouter(prefix="/api")


# ---- dependencies ---------------------------------------------------------------------------------
def get_db(request: Request) -> Iterator[Session]:
    s = session_for(request.app.state.db_url)
    try:
        yield s
    finally:
        s.close()


def _bearer(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    return None


def current_user(request: Request, authorization: Annotated[str | None, Header()] = None) -> User:
    db = session_for(request.app.state.db_url)
    try:
        u = auth.user_for_token(db, _bearer(authorization))
    finally:
        db.close()
    if u is None:
        raise HTTPException(401, "not signed in", headers={"WWW-Authenticate": "Bearer"})
    return u


DB = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(current_user)]


def dbapi(request: Request) -> OpenDriveDBClient:
    return request.app.state.dbapi


DBAPI = Annotated[OpenDriveDBClient, Depends(dbapi)]


def require(u: User, *roles: str) -> None:
    if u.role not in roles and u.role != "admin":
        raise HTTPException(403, f"requires role {' or '.join(roles)}")


# ---- helpers --------------------------------------------------------------------------------------
_rec_cache: dict[str, tuple[float, dict]] = {}


def recording_detail(api: OpenDriveDBClient, rid: str) -> dict:
    hit = _rec_cache.get(rid)
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    try:
        d = api.recording(rid)
    except DBUnavailable as e:
        raise HTTPException(502, str(e)) from e
    _rec_cache[rid] = (time.time(), d)
    return d


def is_member(db: Session, u: User, project_id: str) -> bool:
    if u.role == "admin":
        return True
    return db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id,
                                                  ProjectMember.user_id == u.id)).first() is not None


def get_project(db: Session, u: User, pid: str) -> Project:
    p = db.get(Project, pid)
    if p is None or not is_member(db, u, pid):
        raise HTTPException(404, "project not found")
    return p


def get_task(db: Session, u: User, tid: str) -> tuple[Task, Project]:
    t = db.get(Task, tid)
    if t is None:
        raise HTTPException(404, "task not found")
    return t, get_project(db, u, t.project_id)


def can_edit(u: User, t: Task) -> bool:
    if u.role == "admin":
        return True
    if t.status == "accepted":
        return False
    return t.assignee == u.name or (u.role == "reviewer" and t.status == "submitted")


def current_schema(db: Session, project_id: str) -> LabelSchema:
    s = db.scalars(select(LabelSchema).where(LabelSchema.project_id == project_id)
                   .order_by(LabelSchema.version.desc())).first()
    if s is None:
        raise HTTPException(409, "project has no label schema")
    return s


def schema_version(db: Session, project_id: str, version: int) -> LabelSchema:
    s = db.scalars(select(LabelSchema).where(LabelSchema.project_id == project_id,
                                             LabelSchema.version == version)).first()
    if s is None:
        raise HTTPException(404, f"schema version {version} not found")
    return s


def blind_for(u: User, p: Project) -> bool:
    return p.blind and u.role != "admin"


def blind_recording(rec: dict, task: Task, blind: bool) -> dict:
    if not blind:
        return rec
    r = dict(rec)
    for k in ("participant_ref", "device_callname", "trip_id", "external_key", "places", "device_link",
              "subset_name"):
        r.pop(k, None)
    r["participant_ref"] = task.alias
    r["findings"] = [{k: v for k, v in f.items() if k != "detail"} for f in rec.get("findings", [])]
    r["clips"] = [{**c, "clip_key": None, "participant_ref": task.alias} for c in rec.get("clips", [])]
    return r


def ann_dict(a: Annotation) -> dict:
    return {
        "id": a.id, "task_id": a.task_id, "author": a.author, "schema_version": a.schema_version,
        "kind": a.kind, "label": a.label, "camera": a.camera, "t_start_s": a.t_start_s, "t_end_s": a.t_end_s,
        "clip_id": a.clip_id, "clip_t_s": a.clip_t_s, "certainty": a.certainty, "attributes": a.attributes or {},
        "note": a.note, "rev": a.rev, "created_at": a.created_at.isoformat() if a.created_at else None,
        "updated_at": a.updated_at.isoformat() if a.updated_at else None,
        "deleted_at": a.deleted_at.isoformat() if a.deleted_at else None,
    }


def task_dict(t: Task, blind: bool) -> dict:
    return {
        "id": t.id, "project_id": t.project_id, "recording_id": t.recording_id, "alias": t.alias,
        "participant_ref": t.alias if blind else t.participant_ref, "local_date": t.local_date,
        "assignee": t.assignee, "status": t.status, "priority": t.priority, "overlap_of": t.overlap_of,
        "schema_version": t.schema_version, "time_spent_s": round(t.time_spent_s or 0, 1),
        "created_at": t.created_at, "updated_at": t.updated_at, "submitted_at": t.submitted_at,
    }


def log_event(db: Session, a: Annotation, actor: str, action: str, before: dict | None) -> None:
    db.add(AnnotationEvent(annotation_id=a.id, task_id=a.task_id, actor=actor, action=action, before=before,
                           after=ann_dict(a)))


def touch_in_progress(t: Task) -> None:
    if t.status in ("todo", "rejected"):
        t.status = "in_progress"


# ---- request bodies ---------------------------------------------------------------------------------
class LoginIn(BaseModel):
    name: str
    password: str


class UserIn(BaseModel):
    name: str = Field(pattern=r"^[A-Za-z0-9_.-]{2,64}$")
    password: str = Field(min_length=8)
    role: Literal["annotator", "reviewer", "admin"] = "annotator"
    display_name: str | None = None


class UserPatch(BaseModel):
    role: Literal["annotator", "reviewer", "admin"] | None = None
    active: bool | None = None
    display_name: str | None = None
    password: str | None = Field(None, min_length=8)


class ProjectIn(BaseModel):
    name: str
    description: str = ""
    guidelines: str = ""
    blind: bool = True
    event_tolerance_s: float = 1.0
    schema_definition: dict | None = None
    member_ids: list[str] = []


class ProjectPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    guidelines: str | None = None
    blind: bool | None = None
    event_tolerance_s: float | None = None
    archived: bool | None = None


class SchemaIn(BaseModel):
    definition: dict
    note: str = ""


class TasksIn(BaseModel):
    recording_ids: list[str]
    assignees: list[str] = []
    overlap_fraction: float = Field(0.0, ge=0, le=1, description="share of recordings given to a 2nd annotator")
    priority: int = 0


class TaskPatch(BaseModel):
    assignee: str | None = None
    priority: int | None = None
    status: Literal["todo", "in_progress"] | None = None


class AnnotationIn(BaseModel):
    id: str | None = Field(None, description="client-generated id (idempotent offline replay)")
    kind: Literal["event", "segment", "flag"]
    label: str
    camera: Literal["road", "driver", "both"] | None = None
    t_start_s: float
    t_end_s: float | None = None
    clip_id: str | None = None
    clip_t_s: float | None = None
    certainty: Literal["sure", "unsure"] = "sure"
    attributes: dict[str, Any] = {}
    note: str = ""


class AnnotationPatch(BaseModel):
    rev: int
    label: str | None = None
    camera: Literal["road", "driver", "both"] | None = None
    t_start_s: float | None = None
    t_end_s: float | None = None
    clip_id: str | None = None
    clip_t_s: float | None = None
    certainty: Literal["sure", "unsure"] | None = None
    attributes: dict[str, Any] | None = None
    note: str | None = None


class ReviewIn(BaseModel):
    decision: Literal["accept", "reject"]
    comment: str = ""


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    t_s: float | None = None
    annotation_id: str | None = None


class TimeIn(BaseModel):
    seconds: float = Field(ge=0, le=600)


# ---- auth & users ---------------------------------------------------------------------------------
def user_out(u: User) -> dict:
    return {"id": u.id, "name": u.name, "display_name": u.display_name, "role": u.role, "active": u.active,
            "color": u.color}


@router.post("/auth/login", tags=["auth"])
def login(body: LoginIn, request: Request, db: DB):
    u = db.scalars(select(User).where(User.name == body.name.lower())).first()
    if u is None or not u.active or not auth.check_password(body.password, u.pw_hash):
        raise HTTPException(401, "wrong name or password")
    tok, exp = auth.issue_token(db, u, request.app.state.settings.token_ttl_hours)
    return {"token": tok, "expires_at": exp, "user": user_out(u)}


@router.post("/auth/logout", tags=["auth"])
def logout(db: DB, authorization: Annotated[str | None, Header()] = None):
    if tok := _bearer(authorization):
        auth.revoke_token(db, tok)
    return {"ok": True}


@router.get("/me", tags=["auth"])
def me(u: CurrentUser):
    return user_out(u)


@router.get("/users", tags=["users"])
def list_users(u: CurrentUser, db: DB):
    return [user_out(x) for x in db.scalars(select(User).order_by(User.name))]


@router.post("/users", tags=["users"])
def add_user(body: UserIn, u: CurrentUser, db: DB):
    require(u, "admin")
    if db.scalars(select(User).where(User.name == body.name.lower())).first():
        raise HTTPException(409, "name taken")
    return user_out(auth.create_user(db, body.name, body.password, body.role, body.display_name))


@router.patch("/users/{uid}", tags=["users"])
def patch_user(uid: str, body: UserPatch, u: CurrentUser, db: DB):
    if uid != u.id:
        require(u, "admin")
    x = db.get(User, uid)
    if x is None:
        raise HTTPException(404)
    if (body.role is not None or body.active is not None) and u.role != "admin":
        raise HTTPException(403)
    for k in ("role", "active", "display_name"):
        if getattr(body, k) is not None:
            setattr(x, k, getattr(body, k))
    if body.password:
        x.pw_hash = auth.hash_password(body.password)
    db.commit()
    return user_out(x)


# ---- OpenDriveDB passthrough -------------------------------------------------------------------------
@router.get("/db/status", tags=["opendrivedb"])
def db_status(u: CurrentUser, api: DBAPI):
    try:
        h = api.health()
        s = api.stats() if u.role in ("admin", "reviewer") else None
        return {"ok": True, "url": api.base_url, "health": h, "stats": s}
    except DBUnavailable as e:
        return {"ok": False, "url": api.base_url, "error": str(e)}


@router.get("/db/participants", tags=["opendrivedb"])
def db_participants(u: CurrentUser, api: DBAPI):
    require(u, "admin")
    try:
        return api.participants()
    except DBUnavailable as e:
        raise HTTPException(502, str(e)) from e


@router.get("/db/recordings", tags=["opendrivedb"])
def db_recordings(request: Request, u: CurrentUser, api: DBAPI, db: DB, project_id: str | None = None):
    require(u, "reviewer")
    params = {k: v for k, v in request.query_params.items() if k != "project_id"}
    try:
        page = api.recordings(**params)
    except DBUnavailable as e:
        raise HTTPException(502, str(e)) from e
    if project_id:
        have = Counter(rid for (rid,) in db.execute(select(Task.recording_id).where(Task.project_id == project_id)))
        for r in page["items"]:
            r["tasks_in_project"] = have.get(r["id"], 0)
    if u.role != "admin":
        for r in page["items"]:
            for k in ("participant_ref", "device_callname", "trip_id", "external_key", "places"):
                r.pop(k, None)
    return page


# ---- projects ---------------------------------------------------------------------------------------
@router.get("/schema-template", tags=["projects"])
def schema_template(u: CurrentUser):
    return default_schema()


def project_out(db: Session, p: Project) -> dict:
    counts = dict(db.execute(select(Task.status, func.count()).where(Task.project_id == p.id)
                             .group_by(Task.status)).all())
    schema = db.scalars(select(LabelSchema).where(LabelSchema.project_id == p.id)
                        .order_by(LabelSchema.version.desc())).first()
    members = db.execute(select(User).join(ProjectMember, ProjectMember.user_id == User.id)
                         .where(ProjectMember.project_id == p.id)).scalars().all()
    return {"id": p.id, "name": p.name, "description": p.description, "guidelines": p.guidelines,
            "blind": p.blind, "event_tolerance_s": p.event_tolerance_s, "archived": p.archived,
            "created_by": p.created_by, "created_at": p.created_at, "task_counts": counts,
            "schema_version": schema.version if schema else None,
            "members": [user_out(m) for m in members]}


@router.get("/projects", tags=["projects"])
def list_projects(u: CurrentUser, db: DB):
    ps = db.scalars(select(Project).order_by(Project.created_at.desc())).all()
    return [project_out(db, p) for p in ps if is_member(db, u, p.id)]


@router.post("/projects", tags=["projects"])
def create_project(body: ProjectIn, u: CurrentUser, db: DB):
    require(u, "admin")
    if db.scalars(select(Project).where(Project.name == body.name)).first():
        raise HTTPException(409, "project name taken")
    try:
        defn = validate_schema(body.schema_definition or default_schema())
    except SchemaError as e:
        raise HTTPException(422, str(e)) from e
    p = Project(name=body.name, description=body.description, guidelines=body.guidelines, blind=body.blind,
                event_tolerance_s=body.event_tolerance_s, created_by=u.name)
    db.add(p)
    db.flush()
    db.add(LabelSchema(project_id=p.id, version=1, definition=defn, note="initial", created_by=u.name))
    for uid in set(body.member_ids) | {u.id}:
        db.add(ProjectMember(project_id=p.id, user_id=uid))
    db.commit()
    return project_out(db, p)


@router.get("/projects/{pid}", tags=["projects"])
def get_project_ep(pid: str, u: CurrentUser, db: DB):
    p = get_project(db, u, pid)
    out = project_out(db, p)
    out["schema"] = current_schema(db, pid).definition
    return out


@router.patch("/projects/{pid}", tags=["projects"])
def patch_project(pid: str, body: ProjectPatch, u: CurrentUser, db: DB):
    require(u, "admin")
    p = get_project(db, u, pid)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(p, k, v)
    db.commit()
    return project_out(db, p)


@router.put("/projects/{pid}/members", tags=["projects"])
def set_members(pid: str, user_ids: list[str], u: CurrentUser, db: DB):
    require(u, "admin")
    get_project(db, u, pid)
    for m in db.scalars(select(ProjectMember).where(ProjectMember.project_id == pid)).all():
        db.delete(m)
    db.flush()
    for uid in set(user_ids):
        if db.get(User, uid):
            db.add(ProjectMember(project_id=pid, user_id=uid))
    db.commit()
    return project_out(db, db.get(Project, pid))


@router.get("/projects/{pid}/schemas", tags=["projects"])
def list_schemas(pid: str, u: CurrentUser, db: DB):
    get_project(db, u, pid)
    return [{"version": s.version, "note": s.note, "created_by": s.created_by, "created_at": s.created_at,
             "definition": s.definition}
            for s in db.scalars(select(LabelSchema).where(LabelSchema.project_id == pid)
                                .order_by(LabelSchema.version.desc()))]


@router.post("/projects/{pid}/schemas", tags=["projects"])
def new_schema(pid: str, body: SchemaIn, u: CurrentUser, db: DB):
    require(u, "admin")
    get_project(db, u, pid)
    try:
        defn = validate_schema(body.definition)
    except SchemaError as e:
        raise HTTPException(422, str(e)) from e
    v = (db.scalar(select(func.max(LabelSchema.version)).where(LabelSchema.project_id == pid)) or 0) + 1
    db.add(LabelSchema(project_id=pid, version=v, definition=defn, note=body.note, created_by=u.name))
    db.commit()
    return {"version": v}


# ---- tasks ------------------------------------------------------------------------------------------
@router.post("/projects/{pid}/tasks", tags=["tasks"])
def create_tasks(pid: str, body: TasksIn, u: CurrentUser, db: DB, api: DBAPI):
    require(u, "admin")
    p = get_project(db, u, pid)
    sv = current_schema(db, pid).version
    n0 = db.scalar(select(func.count()).select_from(Task).where(Task.project_id == pid)) or 0
    assignees = body.assignees or [None]
    rng = random.Random(len(body.recording_ids) + n0)
    created, skipped = [], []
    for i, rid in enumerate(body.recording_ids):
        if db.scalars(select(Task).where(Task.project_id == pid, Task.recording_id == rid,
                                         Task.overlap_of.is_(None))).first():
            skipped.append(rid)
            continue
        rec = recording_detail(api, rid)
        first = assignees[i % len(assignees)]
        t = Task(project_id=pid, recording_id=rid, alias=f"R-{n0 + len(created) + 1:04d}",
                 participant_ref=rec.get("participant_ref"), local_date=rec.get("local_date"), assignee=first,
                 priority=body.priority, schema_version=sv)
        db.add(t)
        db.flush()
        created.append(t)
        others = [a for a in assignees if a and a != first]
        if others and rng.random() < body.overlap_fraction:
            second = others[rng.randrange(len(others))]
            t2 = Task(project_id=pid, recording_id=rid, alias=t.alias, participant_ref=t.participant_ref,
                      local_date=t.local_date, assignee=second, priority=body.priority, schema_version=sv,
                      overlap_of=t.id)
            db.add(t2)
            created.append(t2)
    db.commit()
    return {"created": len(created), "skipped_existing": skipped,
            "tasks": [task_dict(t, blind_for(u, p)) for t in created]}


@router.get("/projects/{pid}/tasks", tags=["tasks"])
def list_tasks(pid: str, u: CurrentUser, db: DB, status: str | None = None, assignee: str | None = None,
               mine: bool = False):
    p = get_project(db, u, pid)
    q = select(Task).where(Task.project_id == pid)
    if status:
        q = q.where(Task.status.in_(status.split(",")))
    if mine or u.role == "annotator":
        q = q.where(Task.assignee == u.name)
    elif assignee:
        q = q.where(Task.assignee == assignee)
    q = q.order_by(Task.priority.desc(), Task.alias, Task.created_at)
    tasks = db.scalars(q).all()
    counts = dict(db.execute(select(Annotation.task_id, func.count()).where(
        Annotation.task_id.in_([t.id for t in tasks]), Annotation.deleted_at.is_(None))
        .group_by(Annotation.task_id)).all())
    return [{**task_dict(t, blind_for(u, p)), "annotation_count": counts.get(t.id, 0)} for t in tasks]


@router.get("/queue/next", tags=["tasks"])
def next_task(project_id: str, u: CurrentUser, db: DB):
    get_project(db, u, project_id)
    for statuses in (("in_progress", "rejected"), ("todo",)):
        t = db.scalars(select(Task).where(Task.project_id == project_id, Task.assignee == u.name,
                                          Task.status.in_(statuses))
                       .order_by(Task.priority.desc(), Task.alias)).first()
        if t:
            return {"task_id": t.id}
    if u.role in ("reviewer", "admin"):
        t = db.scalars(select(Task).where(Task.project_id == project_id, Task.status == "submitted")
                       .order_by(Task.submitted_at)).first()
        if t:
            return {"task_id": t.id, "review": True}
    return {"task_id": None}


@router.get("/tasks/{tid}", tags=["tasks"])
def get_task_ep(tid: str, u: CurrentUser, db: DB, api: DBAPI):
    t, p = get_task(db, u, tid)
    if u.role == "annotator" and t.assignee != u.name:
        raise HTTPException(403, "task is assigned to someone else")
    blind = blind_for(u, p)
    rec = recording_detail(api, t.recording_id)
    try:
        tel = api.telemetry(t.recording_id)
    except DBUnavailable:
        tel = None
    sv = schema_version(db, p.id, t.schema_version) if t.schema_version else current_schema(db, p.id)
    latest = current_schema(db, p.id)
    anns = db.scalars(select(Annotation).where(Annotation.task_id == tid, Annotation.deleted_at.is_(None))
                      .order_by(Annotation.t_start_s)).all()
    siblings = db.scalars(select(Task).where(Task.project_id == p.id, Task.recording_id == t.recording_id,
                                             Task.id != t.id)).all()
    if tel and blind:
        tel = {**tel, "summary": {k: v for k, v in (tel.get("summary") or {}).items()
                                  if k not in ("trip_id", "device_callname")} if tel.get("summary") else None}
    return {
        "task": task_dict(t, blind),
        "project": {"id": p.id, "name": p.name, "guidelines": p.guidelines, "blind": p.blind,
                    "event_tolerance_s": p.event_tolerance_s},
        "schema": {"version": sv.version, "definition": sv.definition, "latest_version": latest.version},
        "recording": blind_recording(rec, t, blind),
        "telemetry": tel,
        "annotations": [ann_dict(a) for a in anns],
        "reviews": [{"reviewer": r.reviewer, "decision": r.decision, "comment": r.comment,
                     "created_at": r.created_at}
                    for r in db.scalars(select(Review).where(Review.task_id == tid).order_by(Review.created_at))],
        "siblings": [{"id": s.id, "assignee": s.assignee, "status": s.status} for s in siblings],
        "can_edit": can_edit(u, t),
    }


@router.patch("/tasks/{tid}", tags=["tasks"])
def patch_task(tid: str, body: TaskPatch, u: CurrentUser, db: DB):
    require(u, "admin")
    t, p = get_task(db, u, tid)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(t, k, v)
    db.commit()
    return task_dict(t, blind_for(u, p))


@router.post("/tasks/{tid}/upgrade-schema", tags=["tasks"])
def upgrade_schema(tid: str, u: CurrentUser, db: DB):
    t, p = get_task(db, u, tid)
    if not can_edit(u, t):
        raise HTTPException(403)
    t.schema_version = current_schema(db, p.id).version
    db.commit()
    return task_dict(t, blind_for(u, p))


@router.post("/tasks/{tid}/time", tags=["tasks"])
def add_time(tid: str, body: TimeIn, u: CurrentUser, db: DB):
    t, _ = get_task(db, u, tid)
    if t.assignee == u.name:
        t.time_spent_s = (t.time_spent_s or 0) + body.seconds
        db.commit()
    return {"time_spent_s": t.time_spent_s}


@router.post("/tasks/{tid}/submit", tags=["tasks"])
def submit(tid: str, u: CurrentUser, db: DB):
    t, p = get_task(db, u, tid)
    if t.assignee != u.name and u.role != "admin":
        raise HTTPException(403, "only the assignee can submit")
    if t.status not in ("todo", "in_progress", "rejected"):
        raise HTTPException(409, f"cannot submit a task that is {t.status}")
    defn = schema_version(db, p.id, t.schema_version).definition
    problems = []
    for a in db.scalars(select(Annotation).where(Annotation.task_id == tid, Annotation.deleted_at.is_(None))):
        ld = find_label(defn, a.kind, a.label) or {}
        for ad in ld.get("attributes", []):
            if ad.get("required") and (a.attributes or {}).get(ad["key"]) in (None, ""):
                problems.append({"annotation_id": a.id, "label": a.label, "t_start_s": a.t_start_s,
                                 "missing": ad["key"]})
    if problems:
        raise HTTPException(409, {"message": "required attributes missing", "problems": problems})
    t.status, t.submitted_at = "submitted", dt.datetime.now(dt.timezone.utc)
    db.commit()
    manager.publish(tid, {"type": "task", "task": task_dict(t, True)})
    return task_dict(t, blind_for(u, p))


@router.post("/tasks/{tid}/review", tags=["tasks"])
def review(tid: str, body: ReviewIn, u: CurrentUser, db: DB):
    require(u, "reviewer")
    t, p = get_task(db, u, tid)
    if t.status != "submitted":
        raise HTTPException(409, "only submitted tasks can be reviewed")
    if t.assignee == u.name and u.role != "admin":
        raise HTTPException(403, "you cannot review your own task")
    db.add(Review(task_id=tid, reviewer=u.name, decision=body.decision, comment=body.comment))
    t.status = "accepted" if body.decision == "accept" else "rejected"
    db.commit()
    manager.publish(tid, {"type": "task", "task": task_dict(t, True)})
    return task_dict(t, blind_for(u, p))


@router.post("/tasks/{tid}/reopen", tags=["tasks"])
def reopen(tid: str, u: CurrentUser, db: DB):
    require(u, "admin")
    t, p = get_task(db, u, tid)
    t.status = "in_progress"
    db.commit()
    return task_dict(t, blind_for(u, p))


@router.get("/tasks/{tid}/media/{clip_id}/{camera}", tags=["tasks"])
def task_media(tid: str, clip_id: str, camera: Literal["road", "driver"], u: CurrentUser, db: DB, api: DBAPI,
               kind: Literal["mp4", "jpg"] = "mp4"):
    t, _ = get_task(db, u, tid)
    rec = recording_detail(api, t.recording_id)
    if clip_id not in {c["id"] for c in rec.get("clips", [])}:
        raise HTTPException(404, "clip is not part of this task's recording")
    try:
        return api.media_url(clip_id, camera, kind)
    except DBUnavailable as e:
        raise HTTPException(502, str(e)) from e


# ---- annotations -------------------------------------------------------------------------------------
@router.get("/tasks/{tid}/annotations", tags=["annotations"])
def list_annotations(tid: str, u: CurrentUser, db: DB, include_deleted: bool = False):
    get_task(db, u, tid)
    q = select(Annotation).where(Annotation.task_id == tid)
    if not include_deleted:
        q = q.where(Annotation.deleted_at.is_(None))
    return [ann_dict(a) for a in db.scalars(q.order_by(Annotation.t_start_s))]


@router.post("/tasks/{tid}/annotations", tags=["annotations"])
def create_annotation(tid: str, body: AnnotationIn, u: CurrentUser, db: DB):
    t, p = get_task(db, u, tid)
    if not can_edit(u, t):
        raise HTTPException(403, "task is not editable by you")
    if body.id and (existing := db.get(Annotation, body.id)):
        if existing.task_id != tid:
            raise HTTPException(409, "id already used")
        return ann_dict(existing)  # idempotent replay
    defn = schema_version(db, p.id, t.schema_version).definition
    try:
        validate_annotation(defn, body.kind, body.label, body.attributes, body.t_start_s, body.t_end_s)
    except SchemaError as e:
        raise HTTPException(422, str(e)) from e
    ld = find_label(defn, body.kind, body.label)
    a = Annotation(task_id=tid, author=u.name, schema_version=t.schema_version, kind=body.kind, label=body.label,
                   camera=body.camera or ld.get("camera", "both"), t_start_s=body.t_start_s, t_end_s=body.t_end_s,
                   clip_id=body.clip_id, clip_t_s=body.clip_t_s, certainty=body.certainty,
                   attributes=body.attributes, note=body.note)
    if body.id:
        a.id = body.id
    db.add(a)
    db.flush()
    log_event(db, a, u.name, "create", None)
    touch_in_progress(t)
    db.commit()
    out = ann_dict(a)
    manager.publish(tid, {"type": "annotation", "action": "create", "annotation": out, "by": u.name})
    return out


def _editable_annotation(db: Session, u: User, aid: str) -> tuple[Annotation, Task, Project]:
    a = db.get(Annotation, aid)
    if a is None:
        raise HTTPException(404, "annotation not found")
    t, p = get_task(db, u, a.task_id)
    if not can_edit(u, t):
        raise HTTPException(403, "task is not editable by you")
    return a, t, p


@router.patch("/annotations/{aid}", tags=["annotations"])
def patch_annotation(aid: str, body: AnnotationPatch, u: CurrentUser, db: DB):
    a, t, p = _editable_annotation(db, u, aid)
    if body.rev != a.rev:
        raise HTTPException(409, {"message": "annotation changed by someone else", "current": ann_dict(a)})
    before = ann_dict(a)
    for k, v in body.model_dump(exclude_unset=True, exclude={"rev"}).items():
        setattr(a, k, v)
    defn = schema_version(db, p.id, t.schema_version).definition
    try:
        validate_annotation(defn, a.kind, a.label, a.attributes, a.t_start_s, a.t_end_s)
    except SchemaError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    a.rev += 1
    a.updated_at = dt.datetime.now(dt.timezone.utc)
    log_event(db, a, u.name, "update", before)
    touch_in_progress(t)
    db.commit()
    out = ann_dict(a)
    manager.publish(a.task_id, {"type": "annotation", "action": "update", "annotation": out, "by": u.name})
    return out


@router.delete("/annotations/{aid}", tags=["annotations"])
def delete_annotation(aid: str, u: CurrentUser, db: DB):
    a, t, _ = _editable_annotation(db, u, aid)
    if a.deleted_at is None:
        before = ann_dict(a)
        a.deleted_at = dt.datetime.now(dt.timezone.utc)
        a.rev += 1
        log_event(db, a, u.name, "delete", before)
        db.commit()
    out = ann_dict(a)
    manager.publish(a.task_id, {"type": "annotation", "action": "delete", "annotation": out, "by": u.name})
    return out


@router.post("/annotations/{aid}/restore", tags=["annotations"])
def restore_annotation(aid: str, u: CurrentUser, db: DB):
    a, t, _ = _editable_annotation(db, u, aid)
    if a.deleted_at is not None:
        before = ann_dict(a)
        a.deleted_at = None
        a.rev += 1
        log_event(db, a, u.name, "restore", before)
        db.commit()
    out = ann_dict(a)
    manager.publish(a.task_id, {"type": "annotation", "action": "create", "annotation": out, "by": u.name})
    return out


@router.get("/annotations/{aid}/history", tags=["annotations"])
def annotation_history(aid: str, u: CurrentUser, db: DB):
    a = db.get(Annotation, aid)
    if a is None:
        raise HTTPException(404)
    get_task(db, u, a.task_id)
    return [{"actor": e.actor, "action": e.action, "at": e.at, "before": e.before, "after": e.after}
            for e in db.scalars(select(AnnotationEvent).where(AnnotationEvent.annotation_id == aid)
                                .order_by(AnnotationEvent.id))]


# ---- comments ------------------------------------------------------------------------------------------
def comment_out(c: Comment) -> dict:
    return {"id": c.id, "task_id": c.task_id, "annotation_id": c.annotation_id, "author": c.author,
            "t_s": c.t_s, "body": c.body, "resolved": c.resolved, "created_at": c.created_at}


@router.get("/tasks/{tid}/comments", tags=["comments"])
def list_comments(tid: str, u: CurrentUser, db: DB):
    get_task(db, u, tid)
    return [comment_out(c) for c in db.scalars(select(Comment).where(Comment.task_id == tid)
                                                .order_by(Comment.created_at))]


@router.post("/tasks/{tid}/comments", tags=["comments"])
def add_comment(tid: str, body: CommentIn, u: CurrentUser, db: DB):
    get_task(db, u, tid)
    c = Comment(task_id=tid, author=u.name, body=body.body, t_s=body.t_s, annotation_id=body.annotation_id)
    db.add(c)
    db.commit()
    out = comment_out(c)
    manager.publish(tid, {"type": "comment", "comment": jsonable(out)})
    return out


@router.post("/comments/{cid}/resolve", tags=["comments"])
def resolve_comment(cid: str, u: CurrentUser, db: DB):
    c = db.get(Comment, cid)
    if c is None:
        raise HTTPException(404)
    get_task(db, u, c.task_id)
    c.resolved = not c.resolved
    db.commit()
    out = comment_out(c)
    manager.publish(c.task_id, {"type": "comment", "comment": jsonable(out)})
    return out


def jsonable(d: dict) -> dict:
    return json.loads(json.dumps(d, default=str))


# ---- quality: stats, agreement ----------------------------------------------------------------------
@router.get("/projects/{pid}/stats", tags=["quality"])
def project_stats(pid: str, u: CurrentUser, db: DB):
    get_project(db, u, pid)
    tasks = db.scalars(select(Task).where(Task.project_id == pid)).all()
    tids = [t.id for t in tasks]
    anns = db.scalars(select(Annotation).where(Annotation.task_id.in_(tids), Annotation.deleted_at.is_(None))).all()
    per_user = defaultdict(lambda: {"tasks": 0, "submitted": 0, "accepted": 0, "rejected": 0, "annotations": 0,
                                    "time_spent_h": 0.0})
    for t in tasks:
        k = t.assignee or "(unassigned)"
        per_user[k]["tasks"] += 1
        per_user[k]["time_spent_h"] += (t.time_spent_s or 0) / 3600
        if t.status in ("submitted", "accepted", "rejected"):
            per_user[k][t.status] += 1
    for a in anns:
        per_user[a.author]["annotations"] += 1
    for v in per_user.values():
        v["time_spent_h"] = round(v["time_spent_h"], 2)
    return {
        "tasks": len(tasks), "by_status": dict(Counter(t.status for t in tasks)),
        "annotations": len(anns), "by_label": dict(Counter(f"{a.kind}:{a.label}" for a in anns).most_common()),
        "unsure_share": round(sum(a.certainty == "unsure" for a in anns) / len(anns), 3) if anns else None,
        "per_annotator": dict(per_user),
        "overlap_pairs": sum(1 for t in tasks if t.overlap_of),
    }


@router.get("/projects/{pid}/agreement", tags=["quality"])
def project_agreement(pid: str, u: CurrentUser, db: DB, api: DBAPI, include_in_progress: bool = False):
    require(u, "reviewer")
    p = get_project(db, u, pid)
    ok_status = {"submitted", "accepted"} | ({"in_progress"} if include_in_progress else set())
    pairs = []
    for t2 in db.scalars(select(Task).where(Task.project_id == pid, Task.overlap_of.is_not(None))).all():
        t1 = db.get(Task, t2.overlap_of)
        if t1 is None or t1.status not in ok_status or t2.status not in ok_status:
            continue
        a1 = [ann_dict(a) for a in db.scalars(select(Annotation).where(Annotation.task_id == t1.id,
                                                                       Annotation.deleted_at.is_(None)))]
        a2 = [ann_dict(a) for a in db.scalars(select(Annotation).where(Annotation.task_id == t2.id,
                                                                       Annotation.deleted_at.is_(None)))]
        dur = None
        try:
            dur = recording_detail(api, t1.recording_id).get("duration_s")
        except HTTPException:
            pass
        pairs.append({"alias": t1.alias, "a": t1.assignee, "b": t2.assignee,
                      "result": compare(a1, a2, dur, p.event_tolerance_s)})
    summary: dict = {"events": defaultdict(list), "segments": defaultdict(list)}
    for pr in pairs:
        for lab, r in pr["result"]["events"].items():
            if r["f1"] is not None:
                summary["events"][lab].append(r["f1"])
        for lab, r in pr["result"]["segments"].items():
            if r["kappa_1s"] is not None:
                summary["segments"][lab].append(r["kappa_1s"])
    return {
        "pairs": pairs, "tolerance_s": p.event_tolerance_s,
        "summary": {
            "event_f1": {k: {"mean": round(sum(v) / len(v), 3), "n": len(v)} for k, v in summary["events"].items()},
            "segment_kappa": {k: {"mean": round(sum(v) / len(v), 3), "n": len(v)}
                              for k, v in summary["segments"].items()},
        },
    }


# ---- export -------------------------------------------------------------------------------------------
@router.get("/projects/{pid}/export", tags=["export"])
def export(pid: str, u: CurrentUser, db: DB, request: Request, accepted_only: bool = True,
           include_participant: bool = False):
    require(u, "reviewer")
    p = get_project(db, u, pid)
    if include_participant and u.role != "admin":
        raise HTTPException(403, "only admins can export participant references")
    q = select(Task).where(Task.project_id == pid)
    if accepted_only:
        q = q.where(Task.status == "accepted")
    tasks = db.scalars(q).all()
    buf = io.StringIO()
    n = 0
    for t in tasks:
        for a in db.scalars(select(Annotation).where(Annotation.task_id == t.id, Annotation.deleted_at.is_(None))
                            .order_by(Annotation.t_start_s)):
            row = {**ann_dict(a), "recording_id": t.recording_id, "task_alias": t.alias,
                   "task_status": t.status, "overlap": bool(t.overlap_of)}
            if include_participant:
                row["participant_ref"] = t.participant_ref
            buf.write(json.dumps(row, default=str) + "\n")
            n += 1
    schemas = {s.version: s.definition for s in db.scalars(select(LabelSchema).where(LabelSchema.project_id == pid))}
    manifest = {
        "tool": "OpenDriveAnnotate", "tool_version": __version__, "format": "jsonl-v1",
        "exported_at": dt.datetime.now(dt.timezone.utc).isoformat(), "exported_by": u.name,
        "project": {"id": p.id, "name": p.name}, "accepted_only": accepted_only,
        "time_base": "seconds on the OpenDriveDB recording timeline (0 = trip start); clip_t_s = seconds in clip",
        "schema_versions": sorted(schemas), "recordings": sorted({t.recording_id for t in tasks}),
        "tasks": len(tasks), "annotations": n,
        "opendrivedb": request.app.state.settings.db_api_url,
    }
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("annotations.jsonl", buf.getvalue())
        zf.writestr("manifest.json", json.dumps(manifest, indent=2))
        zf.writestr("schemas.json", json.dumps(schemas, indent=2))
    fname = f"{p.name.replace(' ', '_')}-{dt.date.today().isoformat()}.zip"
    return Response(z.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})


# ---- realtime -----------------------------------------------------------------------------------------
async def room_ws(ws: WebSocket, task_id: str, token: str = ""):
    db = session_for(ws.app.state.db_url)
    try:
        u = auth.user_for_token(db, token)
        t = db.get(Task, task_id) if u else None
        if u is None or t is None or not is_member(db, u, t.project_id):
            await ws.close(code=4401)
            return
        name, color, uname = u.display_name, u.color, u.name
    finally:
        db.close()
    await ws.accept()
    room, m = await manager.join(task_id, ws, uname, name, color)
    try:
        while True:
            msg = await ws.receive_json()
            if isinstance(msg, dict):
                await manager.handle(room, m, msg)
    except (WebSocketDisconnect, RuntimeError, ValueError):
        pass
    finally:
        await manager.leave(room, m)


# ---- app factory -------------------------------------------------------------------------------------
def create_app(settings: Settings | None = None, dbapi_client: OpenDriveDBClient | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="OpenDriveAnnotate", version=__version__,
                  description="Collaborative annotation of two-camera driving video served by OpenDriveDB.")
    app.state.settings = settings
    app.state.db_url = settings.resolved_database_url()
    app.state.dbapi = dbapi_client or OpenDriveDBClient(settings.db_api_url, settings.db_api_token)
    session_for(app.state.db_url).close()  # create tables
    app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o],
                       allow_methods=["*"], allow_headers=["*"])

    @app.on_event("startup")
    async def _startup():  # noqa: ANN202
        import asyncio
        manager.loop = asyncio.get_running_loop()

    @app.get("/health", tags=["meta"])
    def health():
        return {"status": "ok", "version": __version__}

    app.include_router(router)
    app.add_api_websocket_route("/ws/tasks/{task_id}", room_ws)

    dist = settings.web_dist
    if dist and Path(dist).is_dir():
        root = Path(dist).resolve()

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            f = (root / path).resolve()
            if path and f.is_file() and root in f.parents:
                return FileResponse(f)
            return FileResponse(root / "index.html")

    return app
