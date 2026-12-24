"""FastAPI application entrypoint for AgentThrottleFit."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from .algo import SOLVER_VERSION
from .api import benchmarks, health, planner, runs, traces
from .db.config import load_settings
from .db.connection import get_database, ping_database
from .db.schema import ensure_schema
from .db.seed import seed_demo_data


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = load_settings(require_db=False)
    # On Vercel serverless cold starts, skip redundant DDL/seeding pings
    if not settings.is_vercel and settings.is_configured:
        status = ping_database(settings)
        if status["connected"]:
            db = get_database(settings=settings)
            ensure_schema(db, is_vercel=False)
            seed_demo_data(db, force=False)
    yield


def create_app() -> FastAPI:
    settings = load_settings(require_db=False)
    app = FastAPI(
        title="AgentThrottleFit API",
        description=(
            "Deterministic AI-agent workload capacity & safe concurrency optimizer "
            "powered by Binary Search on Answer, versioned provider semantics, and exact-integer limiters."
        ),
        version=SOLVER_VERSION,
        lifespan=lifespan,
    )
    app.add_middleware(GZipMiddleware, minimum_size=500)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins) if settings.cors_origins else ["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Server-Timing"],
    )
    app.include_router(health.router)
    app.include_router(planner.router)
    app.include_router(traces.router)
    app.include_router(runs.router)
    app.include_router(benchmarks.router)
    return app


app = create_app()
