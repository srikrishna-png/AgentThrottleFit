"""Saved optimization runs, comparison, export (JSON/CSV), and analytics routes."""

from __future__ import annotations

import csv
import io
import json
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from ..db.config import load_settings
from ..db.connection import get_database
from ..db.repositories import delete_run, get_analytics, get_run, list_runs
from ..db.schema import ensure_schema

router = APIRouter(prefix="/api", tags=["runs"])


class CompareRequest(BaseModel):
    run_ids: list[str]


def _get_db():
    settings = load_settings(require_db=False)
    try:
        db = get_database(settings=settings)
        ensure_schema(db, is_vercel=settings.is_vercel)
        return db
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/runs")
def runs_list(profile: str | None = None, status: str | None = None, limit: int = 100) -> dict[str, Any]:
    db = _get_db()
    return {"runs": list_runs(db, profile=profile, status=status, limit=min(max(1, limit), 200))}


@router.get("/runs/{run_id}")
def run_detail(run_id: str) -> dict[str, Any]:
    db = _get_db()
    row = get_run(db, run_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Run {run_id!r} not found.")
    return {"run": row}


@router.post("/runs/compare")
def compare_runs(req: CompareRequest) -> dict[str, Any]:
    db = _get_db()
    if len(req.run_ids) < 2:
        raise HTTPException(status_code=422, detail="Provide at least 2 run_ids to compare.")
    rows = []
    for rid in req.run_ids[:6]:
        r = get_run(db, rid)
        if r is None:
            raise HTTPException(status_code=404, detail=f"Run {rid!r} not found.")
        rows.append(r)
    return {"runs": rows}


@router.get("/runs/{run_id}/export")
def export_run(run_id: str, format: str = "json"):
    db = _get_db()
    row = get_run(db, run_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Run {run_id!r} not found.")
    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["field", "value"])
        for k, v in row.items():
            writer.writerow([k, json.dumps(v) if isinstance(v, (dict, list)) else v])
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{run_id}.csv"'},
        )
    return StreamingResponse(
        iter([json.dumps(row, indent=2)]),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{run_id}.json"'},
    )


@router.delete("/runs/{run_id}")
def remove_run(run_id: str) -> dict[str, Any]:
    db = _get_db()
    if not delete_run(db, run_id):
        raise HTTPException(status_code=404, detail=f"Run {run_id!r} not found.")
    return {"deleted": True, "run_id": run_id}


@router.get("/analytics")
def analytics() -> dict[str, Any]:
    db = _get_db()
    return get_analytics(db)
