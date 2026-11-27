from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ODA_", env_file=".env", extra="ignore")

    data_dir: Path = Field(default_factory=lambda: Path.home() / "OpenDriveData" / "annotate")
    database_url: str | None = None

    # OpenDriveDB public API (BUILD-SPEC §2 rule 8: Annotate talks to DB only through its API)
    db_api_url: str = "http://127.0.0.1:8100"
    db_api_token: str = ""

    token_ttl_hours: float = 12
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    web_dist: Path | None = Field(None, description="Serve the built web app from here (single-port deploy)")

    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(self.data_dir / 'opendriveannotate.sqlite').as_posix()}"


@lru_cache
def get_settings() -> Settings:
    return Settings()
