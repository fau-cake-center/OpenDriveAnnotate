"""``opendriveannotate`` command line."""
from __future__ import annotations

import getpass
import json
from typing import Optional

import typer

from .config import get_settings

app = typer.Typer(no_args_is_help=True, help="OpenDriveAnnotate server administration")
user_app = typer.Typer(no_args_is_help=True, help="Manage team accounts")
app.add_typer(user_app, name="user")


def _db():
    from .db import session_for

    return session_for(get_settings().resolved_database_url())


@user_app.command("add")
def user_add(name: str, role: str = typer.Option("annotator", help="annotator | reviewer | admin"),
             display_name: Optional[str] = None, password: Optional[str] = typer.Option(None, help="prompted if omitted")):
    from .auth import create_user

    if role not in ("annotator", "reviewer", "admin"):
        raise typer.BadParameter("role must be annotator, reviewer or admin")
    pw = password or getpass.getpass(f"password for {name}: ")
    if len(pw) < 8:
        raise typer.BadParameter("password must have at least 8 characters")
    u = create_user(_db(), name, pw, role, display_name)
    typer.echo(f"created {u.name} ({u.role})")


@user_app.command("list")
def user_list():
    from sqlalchemy import select

    from .models import User

    for u in _db().scalars(select(User).order_by(User.name)):
        typer.echo(f"{u.name:20s} {u.role:10s} {'active' if u.active else 'disabled'}")


@user_app.command("passwd")
def user_passwd(name: str):
    from sqlalchemy import select

    from .auth import hash_password
    from .models import User

    db = _db()
    u = db.scalars(select(User).where(User.name == name.lower())).first()
    if not u:
        raise typer.BadParameter("no such user")
    u.pw_hash = hash_password(getpass.getpass("new password: "))
    db.commit()
    typer.echo("updated")


@app.command()
def check():
    """Check the connection to OpenDriveDB."""
    from .dbclient import OpenDriveDBClient

    s = get_settings()
    c = OpenDriveDBClient(s.db_api_url, s.db_api_token)
    typer.echo(json.dumps({"health": c.health(), "stats": c.stats()}, indent=2, default=str))


@app.command()
def serve(host: str = "127.0.0.1", port: int = 8200, reload: bool = False):
    """Run the API (localhost by default; put it behind TLS before exposing it to a team network)."""
    import uvicorn

    uvicorn.run("opendriveannotate.main:app", host=host, port=port, reload=reload)


if __name__ == "__main__":
    app()
