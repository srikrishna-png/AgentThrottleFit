"""Trace CRUD, CSV/JSON upload (4.5 MB default app cap), synthetic generation, and anomalies."""

from __future__ import annotations

import csv
import io
import json
from typing import Any, Literal

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from ..algo.anomalies import analyze_trace_anomalies
from ..algo.generator import generate_trace
from ..algo.schema import ValidationError
from ..algo.workload import Job, job_from_flat_event
from ..db.config import load_settings
from ..db.connection import get_database
from ..db.repositories import delete_trace, get_trace_preview, list_traces, load_trace_jobs, save_trace
from ..db.schema import ensure_schema
from ..db.seed import seed_demo_data

router = APIRouter(prefix="/api/traces", tags=["traces"])


class GenerateTraceRequest(BaseModel):
    name: str = "Generated Agent Trace"
    num_jobs: int = Field(default=60, ge=1, le=5_000)
    num_agents: int = Field(default=10, ge=1, le=1_000)
    kind: Literal["chat_steady", "coding_agent_loops", "eval_burst_max_tokens_trap", "fixed_order_burst"] = "fixed_order_burst"
    seed: int = 42
    model: str = "gpt-4o"
    deadline_slack_ms: int = Field(default=120_000, ge=1_000)
    arrival_span_ms: int = Field(default=60_000, ge=1_000)


def _get_db():
    settings = load_settings(require_db=False)
    try:
        db = get_database(settings=settings)
        ensure_schema(db, is_vercel=settings.is_vercel)
        return db, settings
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("")
def traces_list() -> dict[str, Any]:
    db, _ = _get_db()
    return {"traces": list_traces(db)}


@router.get("/{trace_id}")
def trace_detail(trace_id: str, limit: int = 60) -> dict[str, Any]:
    db, _ = _get_db()
    meta, preview = get_trace_preview(db, trace_id, limit=min(max(1, limit), 200))
    if meta is None:
        raise HTTPException(status_code=404, detail=f"Trace {trace_id!r} not found.")
    return {"trace": meta, "preview": preview}


@router.get("/{trace_id}/anomalies")
def trace_anomalies(trace_id: str) -> dict[str, Any]:
    db, _ = _get_db()
    meta, jobs = load_trace_jobs(db, trace_id, profile_key="anomalies")
    if meta is None:
        raise HTTPException(status_code=404, detail=f"Trace {trace_id!r} not found.")
    return {"trace_id": trace_id, "anomalies": analyze_trace_anomalies(jobs)}


@router.post("/upload", status_code=201)
async def upload_trace(
    file: UploadFile = File(...),
    name: str = Form("Uploaded Trace"),
) -> dict[str, Any]:
    db, settings = _get_db()
    body = await file.read()
    if len(body) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=(
                f"Upload exceeds default app limit of {settings.max_upload_bytes // 1_048_576} MB "
                "(matches Vercel default body cap; 50k-event traces are generated locally/server-side)."
            ),
        )
    filename = (file.filename or "").lower()
    try:
        text = body.decode("utf-8")
        if filename.endswith(".csv"):
            reader = csv.DictReader(io.StringIO(text))
            jobs = []
            for idx, row in enumerate(reader):
                parsed = {
                    "request_id": row.get("request_id") or f"csv_{idx}",
                    "job_id": row.get("job_id") or f"job_csv_{idx}",
                    "agent_id": row.get("agent_id") or f"ag_{idx}",
                    "arrival_ms": int(row["arrival_ms"]),
                    "duration_ms": int(row.get("duration_ms") or row["model_latency_ms"]),
                    "input_tokens": int(row["input_tokens"]),
                    "estimated_input_tokens": int(row.get("estimated_input_tokens") or row["input_tokens"]),
                    "output_tokens": int(row["output_tokens"]),
                    "max_output_tokens": int(row["max_output_tokens"]),
                    "cached_tokens": int(row.get("cached_tokens") or 0),
                    "tool_calls": int(row.get("tool_calls") or 0),
                    "best_of": int(row.get("best_of") or 1),
                    "deadline_ms": int(row["deadline_ms"]),
                    "model": row.get("model") or "gpt-4o",
                }
                jobs.append(job_from_flat_event(parsed))
        else:
            data = json.loads(text)
            raw_list = data["jobs"] if isinstance(data, dict) and "jobs" in data else data
            if not isinstance(raw_list, list):
                raise ValidationError("JSON upload must be a list of jobs/events or {'jobs': [...]}.")
            if raw_list and "requests" in raw_list[0]:
                jobs = [Job.from_dict(item) for item in raw_list]
            else:
                jobs = [job_from_flat_event(item) for item in raw_list]
        meta = save_trace(db, name=name, source="upload", workload_kind="uploaded", jobs=jobs, description=f"Uploaded from {file.filename}")
        return {"trace": meta}
    except (ValidationError, KeyError, ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=422, detail=f"Invalid trace file: {exc}") from exc


@router.post("/generate", status_code=201)
def generate_and_save(req: GenerateTraceRequest) -> dict[str, Any]:
    db, _ = _get_db()
    jobs = generate_trace(
        num_jobs=req.num_jobs,
        num_agents=req.num_agents,
        kind=req.kind,
        seed=req.seed,
        model=req.model,
        deadline_slack_ms=req.deadline_slack_ms,
        arrival_span_ms=req.arrival_span_ms,
    )
    meta = save_trace(
        db,
        name=req.name,
        source="generated",
        workload_kind=req.kind,
        jobs=jobs,
        description=f"Synthetic {req.kind} trace (seed={req.seed}, {req.num_jobs} jobs).",
    )
    return {"trace": meta}


@router.post("/seed")
def seed_traces(force: bool = False) -> dict[str, Any]:
    db, _ = _get_db()
    return seed_demo_data(db, force=force)


@router.delete("/{trace_id}")
def remove_trace(trace_id: str) -> dict[str, Any]:
    db, _ = _get_db()
    if not delete_trace(db, trace_id):
        raise HTTPException(status_code=404, detail=f"Trace {trace_id!r} not found.")
    return {"deleted": True, "trace_id": trace_id}
