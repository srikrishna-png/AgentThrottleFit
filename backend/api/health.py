"""Health, provider catalog, and PTU model catalog routes."""

from __future__ import annotations

from fastapi import APIRouter

from ..algo import SOLVER_VERSION
from ..algo.providers import list_profiles
from ..algo.ptu import get_ptu_models
from ..db.config import load_settings
from ..db.connection import ping_database

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health")
def health() -> dict:
    settings = load_settings(require_db=False)
    db_status = ping_database(settings)
    return {
        "status": "ok" if db_status["connected"] else "degraded",
        "solver_version": SOLVER_VERSION,
        "env": "vercel" if settings.is_vercel else "local",
        "max_upload_bytes": settings.max_upload_bytes,
        "db": db_status,
    }


@router.get("/providers")
def providers() -> dict:
    return {
        "profiles": [p.to_metadata() for p in list_profiles()],
        "ptu_models": get_ptu_models(),
    }
