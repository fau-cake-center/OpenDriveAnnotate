"""Client for OpenDriveDB's public API (the only coupling between the two systems)."""
from __future__ import annotations

from typing import Any

import httpx


class DBUnavailable(RuntimeError):
    pass


class OpenDriveDBClient:
    def __init__(self, base_url: str, token: str, transport: httpx.BaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self._client = httpx.Client(base_url=self.base_url, headers={"Authorization": f"Bearer {token}"},
                                    timeout=30, transport=transport)

    def _get(self, path: str, **params) -> Any:
        try:
            r = self._client.get(path, params={k: v for k, v in params.items() if v is not None})
        except httpx.HTTPError as e:
            raise DBUnavailable(f"OpenDriveDB unreachable at {self.base_url}: {e}") from e
        if r.status_code >= 400:
            raise DBUnavailable(f"OpenDriveDB {path} -> {r.status_code}: {r.text[:300]}")
        return r.json()

    def health(self) -> dict:
        return self._get("/health")

    def stats(self) -> dict:
        return self._get("/api/v1/stats")

    def participants(self) -> list[dict]:
        return self._get("/api/v1/participants")

    def recordings(self, **filters) -> dict:
        return self._get("/api/v1/recordings", **filters)

    def all_recordings(self, **filters) -> list[dict]:
        out, cursor = [], None
        while True:
            page = self.recordings(limit=500, cursor=cursor, **filters)
            out += page["items"]
            cursor = page.get("next_cursor")
            if not cursor:
                return out

    def recording(self, rid: str) -> dict:
        return self._get(f"/api/v1/recordings/{rid}")

    def telemetry(self, rid: str) -> dict:
        return self._get(f"/api/v1/recordings/{rid}/telemetry")

    def media_url(self, clip_id: str, camera: str, kind: str = "mp4") -> dict:
        return self._get(f"/api/v1/clips/{clip_id}/media/{camera}", kind=kind)
