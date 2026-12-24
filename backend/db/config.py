"""Strict startup configuration loader (no silent fallback to an unintended database)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ENV_PATH = Path(__file__).resolve().parents[2] / ".env"
if ENV_PATH.exists():
    load_dotenv(ENV_PATH)


@dataclass(frozen=True)
class AppSettings:
    mongodb_uri: str | None
    mongodb_db: str
    cors_origins: tuple[str, ...]
    max_upload_bytes: int
    is_vercel: bool
    is_configured: bool


def load_settings(*, require_db: bool = False) -> AppSettings:
    """Load and validate environment settings.

    Never silently connects to an unintended database. When `require_db=True`
    (e.g. strict deployment mode), raises RuntimeError if MONGODB_URI is missing.
    """
    is_vercel = os.environ.get("VERCEL") == "1"
    raw_uri = os.environ.get("MONGODB_URI")
    if raw_uri is not None:
        raw_uri = raw_uri.strip()
    if not raw_uri and require_db:
        raise RuntimeError("MONGODB_URI environment variable is required and was not set.")
    if raw_uri and not (raw_uri.startswith("mongodb://") or raw_uri.startswith("mongodb+srv://")):
        raise RuntimeError(f"Invalid MONGODB_URI scheme (must start with mongodb:// or mongodb+srv://): {raw_uri[:20]!r}")

    db_name = os.environ.get("MONGODB_DB", "agentthrottlefit").strip()
    if not db_name:
        raise RuntimeError("MONGODB_DB must not be empty.")

    cors_raw = os.environ.get("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    origins = tuple(o.strip() for o in cors_raw.split(",") if o.strip())

    try:
        max_upload = int(os.environ.get("MAX_UPLOAD_BYTES", str(4_718_592)))  # 4.5 MiB default app cap
    except ValueError as exc:
        raise RuntimeError("MAX_UPLOAD_BYTES must be an integer.") from exc

    return AppSettings(
        mongodb_uri=raw_uri or None,
        mongodb_db=db_name,
        cors_origins=origins,
        max_upload_bytes=max_upload,
        is_vercel=is_vercel,
        is_configured=bool(raw_uri),
    )
