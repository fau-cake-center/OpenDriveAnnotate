"""Collaborative review rooms (BUILD-SPEC Phase A4).

One room per task. The server holds the authoritative playback clock::

    state = {playing, t, rate, at}   # t = recording time (s) at server time `at` (ms since epoch)

so any client computes the expected position as ``t + playing * rate * (now_server - at) / 1000`` and
corrects drift (nudging playbackRate for small drift, seeking for large). Clients estimate the server
clock offset with ping/pong. Control (play/pause/seek/rate) is accepted from the host, or from anyone
when ``free_control`` is on. WebRTC offers/answers/ICE candidates are relayed with ``signal`` messages;
if peer-to-peer fails everything keeps working over this WebSocket.

Single-process implementation; for several server instances put a Redis pub/sub fan-out behind
``RoomManager.publish`` (see ROADMAP).
"""
from __future__ import annotations

import asyncio
import itertools
import time
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket


def now_ms() -> float:
    return time.time() * 1000


@dataclass
class Member:
    conn_id: str
    user: str
    name: str
    color: str
    ws: WebSocket
    presence: dict = field(default_factory=dict)

    def public(self) -> dict:
        return {"conn_id": self.conn_id, "user": self.user, "name": self.name, "color": self.color,
                "presence": self.presence}


@dataclass
class Room:
    task_id: str
    members: dict[str, Member] = field(default_factory=dict)
    host: str | None = None  # conn_id
    free_control: bool = False
    state: dict = field(default_factory=lambda: {"playing": False, "t": 0.0, "rate": 1.0, "at": now_ms()})

    def position(self) -> float:
        s = self.state
        if not s["playing"]:
            return s["t"]
        return s["t"] + s["rate"] * (now_ms() - s["at"]) / 1000

    def snapshot(self) -> dict:
        return {"state": self.state, "host": self.host, "free_control": self.free_control,
                "members": [m.public() for m in self.members.values()], "server_time": now_ms()}


class RoomManager:
    def __init__(self) -> None:
        self.rooms: dict[str, Room] = {}
        self._ids = itertools.count(1)
        self.loop: asyncio.AbstractEventLoop | None = None

    async def _send(self, m: Member, msg: dict) -> None:
        try:
            await m.ws.send_json(msg)
        except Exception:
            pass

    async def broadcast(self, room: Room, msg: dict, exclude: str | None = None) -> None:
        await asyncio.gather(*(self._send(m, msg) for cid, m in list(room.members.items()) if cid != exclude))

    def publish(self, task_id: str, msg: dict) -> None:
        """Thread-safe fan-out from REST handlers (annotation changes)."""
        room = self.rooms.get(task_id)
        if room is None or self.loop is None:
            return
        asyncio.run_coroutine_threadsafe(self.broadcast(room, msg), self.loop)

    async def join(self, task_id: str, ws: WebSocket, user: str, name: str, color: str) -> tuple[Room, Member]:
        room = self.rooms.setdefault(task_id, Room(task_id))
        m = Member(conn_id=f"c{next(self._ids)}", user=user, name=name, color=color, ws=ws)
        room.members[m.conn_id] = m
        if room.host is None:
            room.host = m.conn_id
        await self._send(m, {"type": "welcome", "conn_id": m.conn_id, **room.snapshot()})
        await self.broadcast(room, {"type": "joined", "member": m.public(), "host": room.host}, exclude=m.conn_id)
        return room, m

    async def leave(self, room: Room, m: Member) -> None:
        room.members.pop(m.conn_id, None)
        if room.host == m.conn_id:
            room.host = next(iter(room.members), None)
            if room.host is None and room.state["playing"]:
                room.state = {**room.state, "t": room.position(), "playing": False, "at": now_ms()}
        await self.broadcast(room, {"type": "left", "conn_id": m.conn_id, "host": room.host})
        if not room.members:
            self.rooms.pop(room.task_id, None)

    async def handle(self, room: Room, m: Member, msg: dict[str, Any]) -> None:
        t = msg.get("type")
        if t == "ping":
            await self._send(m, {"type": "pong", "c": msg.get("c"), "s": now_ms()})
        elif t == "control":
            if room.host != m.conn_id and not room.free_control:
                await self._send(m, {"type": "error", "error": "only the host controls playback"})
                return
            s = dict(room.state)
            pos = room.position()
            action = msg.get("action")
            if action == "play":
                s.update(playing=True, t=float(msg.get("t", pos)))
            elif action == "pause":
                s.update(playing=False, t=float(msg.get("t", pos)))
            elif action == "seek":
                s.update(t=max(0.0, float(msg.get("t", pos))))
            elif action == "rate":
                s.update(t=pos, rate=min(4.0, max(0.1, float(msg.get("rate", 1.0)))))
            else:
                return
            s["at"] = now_ms()
            room.state = s
            await self.broadcast(room, {"type": "state", "state": s, "by": m.conn_id, "server_time": s["at"]})
        elif t == "presence":
            m.presence = {k: msg.get(k) for k in ("t", "playing", "camera", "label") if k in msg}
            await self.broadcast(room, {"type": "presence", "conn_id": m.conn_id, "presence": m.presence},
                                 exclude=m.conn_id)
        elif t == "take_host":
            room.host = m.conn_id
            await self.broadcast(room, {"type": "host", "host": room.host})
        elif t == "free_control":
            if room.host == m.conn_id:
                room.free_control = bool(msg.get("on"))
                await self.broadcast(room, {"type": "free_control", "on": room.free_control})
        elif t == "signal":
            target = room.members.get(str(msg.get("to")))
            if target:
                await self._send(target, {"type": "signal", "from": m.conn_id, "data": msg.get("data")})
        elif t == "chat":
            text = str(msg.get("text", ""))[:2000]
            if text:
                await self.broadcast(room, {"type": "chat", "from": m.conn_id, "name": m.name, "text": text,
                                            "t": msg.get("t"), "at": now_ms()})


manager = RoomManager()
