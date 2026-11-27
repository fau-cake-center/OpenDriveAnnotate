"""Local accounts for the annotation team (dev/lab). FAU SSO plugs in behind the same ``current_user``
dependency later (BUILD-SPEC Q4). Passwords: PBKDF2-SHA256, 310k iterations. Tokens are stored hashed."""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import AuthToken, User

ITER = 310_000
PALETTE = ["#4c8bf5", "#e5484d", "#30a46c", "#f5a524", "#8e4ec6", "#12a594", "#d6409f", "#e54d2e", "#0090ff"]


def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, ITER)
    return f"pbkdf2_sha256${ITER}${salt.hex()}${dk.hex()}"


def check_password(pw: str, stored: str) -> bool:
    try:
        _, it, salt, dk = stored.split("$")
        got = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(it))
        return hmac.compare_digest(got.hex(), dk)
    except ValueError:
        return False


def _th(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_user(db: Session, name: str, password: str, role: str = "annotator", display_name: str | None = None) -> User:
    n = db.query(User).count()
    u = User(name=name.lower(), display_name=display_name or name, role=role, pw_hash=hash_password(password),
             color=PALETTE[n % len(PALETTE)])
    db.add(u)
    db.commit()
    return u


def issue_token(db: Session, user: User, hours: float) -> tuple[str, dt.datetime]:
    tok = secrets.token_urlsafe(32)
    exp = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=hours)
    db.add(AuthToken(token_hash=_th(tok), user_id=user.id, expires_at=exp))
    db.commit()
    return tok, exp


def user_for_token(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    t = db.scalars(select(AuthToken).where(AuthToken.token_hash == _th(token))).first()
    if t is None:
        return None
    exp = t.expires_at if t.expires_at.tzinfo else t.expires_at.replace(tzinfo=dt.timezone.utc)
    if exp < dt.datetime.now(dt.timezone.utc) or not t.user.active:
        return None
    return t.user


def revoke_token(db: Session, token: str) -> None:
    t = db.get(AuthToken, _th(token))
    if t:
        db.delete(t)
        db.commit()
