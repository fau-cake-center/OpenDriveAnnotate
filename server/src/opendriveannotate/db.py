from __future__ import annotations

from functools import lru_cache

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from .models import Base


@lru_cache
def _factory(url: str) -> sessionmaker[Session]:
    kw = {"connect_args": {"check_same_thread": False}} if url.startswith("sqlite") else {}
    eng = create_engine(url, future=True, **kw)
    if url.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _p(conn, _):  # noqa: ANN001
            c = conn.cursor()
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA foreign_keys=ON")
            c.close()
    Base.metadata.create_all(eng)
    return sessionmaker(eng, expire_on_commit=False)


def session_for(url: str) -> Session:
    return _factory(url)()
