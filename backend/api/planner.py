"""Planning, stateless What-If, Trace Replay, and separate PTU Estimator routes."""

from __future__ import annotations

import time
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from ..algo.planner import plan_safe_range
from ..algo.ptu import estimate_ptu_for_jobs
from ..algo.schema import ValidationError
from ..algo.workload import AESConfig, Job, job_from_flat_event
from ..db.config import load_settings
from ..db.connection import get_database
from ..db.repositories import load_trace_jobs, save_plan_run
from ..db.schema import ensure_schema

router = APIRouter(prefix="/api", tags=["planner"])


class PlanRequest(BaseModel):
    trace_id: str | None = None
    inline_jobs: list[dict[str, Any]] | None = None
    inline_flat_events: list[dict[str, Any]] | None = None
    provider_profile: str = "openai_preflight"
    model: str = "gpt-4o"
    quota_tpm: int = Field(default=100_000, ge=1)
    fixed_rpm: int | None = Field(default=500, ge=1)
    short_rpm_window_ms: int | None = Field(default=None, ge=1000, le=60_000)
    limiter: Literal["sliding_window_strict_fifo", "token_bucket"] = "sliding_window_strict_fifo"
    alpha_num: int = Field(default=1, ge=1)
    alpha_den: int = Field(default=1, ge=1)
    q_search_lo: int = Field(default=1, ge=1)
    q_search_hi: int = Field(default=1_000_000, ge=1)
    grid_step: int = Field(default=1_000, ge=1)
    aes_per_sandbox: int = Field(default=1, ge=1)
    max_inflight_requests: int = Field(default=1, ge=1)
    usd_per_sandbox_month: float = Field(default=15.0, ge=0.0)
    usd_per_1k_tpm_month: float = Field(default=0.0, ge=0.0)
    max_output_tokens_override: int | None = Field(default=None, ge=0)
    persist_run: bool = True
    include_schedules: bool = True


class WhatIfOverride(PlanRequest):
    persist_run: bool = False
    max_output_tokens_override: int | None = Field(default=None, ge=0)
    deadline_scale: float = Field(default=1.0, gt=0.0, le=20.0)
    retry_multiplier: float = Field(default=1.0, ge=1.0, le=5.0)


class PTUEstimateRequest(BaseModel):
    trace_id: str | None = None
    inline_jobs: list[dict[str, Any]] | None = None
    model: str = "gpt-4o"
    window_minutes: float | None = Field(default=None, gt=0.0)
    headroom_multiplier: float = Field(default=1.0, ge=1.0)


def _resolve_jobs(req: PlanRequest, profile_key: str) -> tuple[str, str, list[Job], float]:
    t_db = time.perf_counter()
    if req.inline_jobs is not None:
        jobs = [Job.from_dict(j) for j in req.inline_jobs]
        return "inline", "Inline Trace", jobs, 0.0
    if req.inline_flat_events is not None:
        jobs = [job_from_flat_event(e) for e in req.inline_flat_events]
        return "inline-flat", "Inline Flat Events", jobs, 0.0
    if not req.trace_id:
        raise HTTPException(status_code=422, detail="Provide trace_id, inline_jobs, or inline_flat_events.")
    settings = load_settings(require_db=False)
    try:
        db = get_database(settings=settings)
        ensure_schema(db, is_vercel=settings.is_vercel)
        meta, jobs = load_trace_jobs(db, req.trace_id, profile_key=profile_key)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if meta is None:
        raise HTTPException(status_code=404, detail=f"Trace {req.trace_id!r} not found.")
    db_ms = (time.perf_counter() - t_db) * 1000.0
    return req.trace_id, meta["name"], jobs, db_ms


def _run_plan_core(req: PlanRequest, response: Response, *, jobs_override: list[Job] | None = None, persist: bool = True) -> dict[str, Any]:
    try:
        if jobs_override is not None:
            trace_id, trace_name, jobs, db_ms = (req.trace_id or "what-if", "What-If Trace", jobs_override, 0.0)
        else:
            trace_id, trace_name, jobs, db_ms = _resolve_jobs(req, req.provider_profile)

        if req.max_output_tokens_override is not None and jobs_override is None:
            patched_jobs: list[Job] = []
            for j in jobs:
                new_reqs = []
                for r in j.requests:
                    d = r.to_dict()
                    d["max_output_tokens"] = req.max_output_tokens_override
                    new_reqs.append(d)
                patched_jobs.append(
                    Job.from_dict(
                        {
                            "job_id": j.job_id,
                            "agent_id": j.agent_id,
                            "arrival_ms": j.arrival_ms,
                            "deadline_ms": j.deadline_ms,
                            "post_compute_ms": j.post_compute_ms,
                            "requests": new_reqs,
                        }
                    )
                )
            jobs = patched_jobs

        result = plan_safe_range(
            jobs,
            profile_id=req.provider_profile,
            quota_tpm=req.quota_tpm,
            fixed_rpm=req.fixed_rpm,
            model=req.model,
            short_rpm_window_ms=req.short_rpm_window_ms,
            limiter=req.limiter,
            alpha_num=req.alpha_num,
            alpha_den=req.alpha_den,
            q_search_lo=req.q_search_lo,
            q_search_hi=req.q_search_hi,
            grid_step=req.grid_step,
            aes_config=AESConfig(aes_per_sandbox=req.aes_per_sandbox, max_inflight_requests=req.max_inflight_requests),
            usd_per_sandbox_month=req.usd_per_sandbox_month,
            usd_per_1k_tpm_month=req.usd_per_1k_tpm_month,
            include_schedules=req.include_schedules,
        )
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    saved_run_id = None
    if persist and req.trace_id and req.inline_jobs is None and req.inline_flat_events is None:
        settings = load_settings(require_db=False)
        try:
            t_save = time.perf_counter()
            db = get_database(settings=settings)
            saved = save_plan_run(db, trace_id=trace_id, trace_name=trace_name, plan_result=result, db_ms=db_ms)
            saved_run_id = saved["run_id"]
            db_ms += (time.perf_counter() - t_save) * 1000.0
        except Exception:  # noqa: BLE001
            saved_run_id = None

    algo_ms = float(result.get("algo_ms", 0.0))
    response.headers["Server-Timing"] = f"db;dur={db_ms:.2f}, algo;dur={algo_ms:.2f}"
    # Attach compact client-side What-If payload when trace is <= 1,000 requests
    req_count = sum(len(j.requests) for j in jobs)
    out = {
        "run_id": saved_run_id,
        "trace_id": trace_id,
        "trace_name": trace_name,
        "job_count": len(jobs),
        "request_count": req_count,
        "timing_ms": {"db_ms": round(db_ms, 2), "algo_ms": round(algo_ms, 2)},
        **result,
    }
    if req_count <= 1_000 and req.include_schedules:
        out["what_if_jobs"] = [j.to_dict() for j in jobs]
    return out


@router.post("/plan")
def create_plan(req: PlanRequest, response: Response) -> dict[str, Any]:
    return _run_plan_core(req, response, persist=req.persist_run)


@router.post("/what-if")
def what_if(req: WhatIfOverride, response: Response) -> dict[str, Any]:
    _, _, jobs, _ = _resolve_jobs(req, req.provider_profile)
    # Apply deterministic overrides without mutating DB
    modified: list[Job] = []
    for j in jobs:
        new_reqs = []
        for r in j.requests:
            d = r.to_dict()
            if req.max_output_tokens_override is not None:
                d["max_output_tokens"] = req.max_output_tokens_override
            if req.retry_multiplier > 1.0:
                d["estimated_input_tokens"] = int(round(d["estimated_input_tokens"] * req.retry_multiplier))
                d["input_tokens"] = int(round(d["input_tokens"] * req.retry_multiplier))
            new_reqs.append(d)
        span = max(0, j.deadline_ms - j.arrival_ms)
        new_dl = j.arrival_ms + max(1, int(round(span * req.deadline_scale)))
        modified.append(
            Job.from_dict(
                {
                    "job_id": j.job_id,
                    "agent_id": j.agent_id,
                    "arrival_ms": j.arrival_ms,
                    "deadline_ms": new_dl,
                    "post_compute_ms": j.post_compute_ms,
                    "requests": new_reqs,
                }
            )
        )
    return _run_plan_core(req, response, jobs_override=modified, persist=False)


@router.post("/compare-providers")
def compare_providers(req: PlanRequest) -> dict[str, Any]:
    """Run all 4 admission/consumption profiles + separate PTU estimator on the exact same workload."""
    try:
        _, trace_name, jobs, _ = _resolve_jobs(req, "compare_all")
        if req.max_output_tokens_override is not None:
            jobs = [
                Job.from_dict(
                    {
                        "job_id": j.job_id,
                        "agent_id": j.agent_id,
                        "arrival_ms": j.arrival_ms,
                        "deadline_ms": j.deadline_ms,
                        "post_compute_ms": j.post_compute_ms,
                        "requests": [
                            {**r.to_dict(), "max_output_tokens": req.max_output_tokens_override}
                            for r in j.requests
                        ],
                    }
                )
                for j in jobs
            ]
        # Keep full replay (no early exit) for interactive traces so 429 wait counts match /api/plan exactly
        full_replay = sum(len(j.requests) for j in jobs) <= 2_000
        rows = []
        for pid in (
            "actual_usage_baseline",
            "openai_preflight",
            "azure_payg_predeploy_plan",
            "azure_payg_foundry_consumption",
        ):
            fixed_rpm = req.fixed_rpm if pid in {"openai_preflight", "actual_usage_baseline"} else None
            if pid in {"openai_preflight", "actual_usage_baseline"} and fixed_rpm is None:
                fixed_rpm = 60
            res = plan_safe_range(
                jobs,
                profile_id=pid,
                quota_tpm=req.quota_tpm,
                fixed_rpm=fixed_rpm,
                model=req.model,
                limiter=req.limiter,
                alpha_num=req.alpha_num,
                alpha_den=req.alpha_den,
                include_schedules=full_replay,
            )
            jr = res.get("joint_replay") or {}
            rows.append(
                {
                    "profile_id": pid,
                    "display_name": res["provider"]["display_name"],
                    "version": res["provider"]["version"],
                    "confidence": res["provider"]["confidence"],
                    "role": res["provider"]["role"],
                    "formula_label": res["provider"]["formula_label"],
                    "status": res["status"],
                    "reserved_tokens": res["accounting_gap"]["provider_accounted_total"],
                    "actual_tokens": res["accounting_gap"]["actual_tokens_total"],
                    "inflation_pct": res["accounting_gap"]["preflight_vs_actual_pct"],
                    "c_min_aes": res["c_min_aes"],
                    "c_max_aes": res["c_max_aes"],
                    "throttled_requests": jr.get("throttled_requests_at_c_min", jr.get("throttled_requests_at_recommended", 0)),
                    "max_wait_ms": jr.get("max_wait_ms_at_c_min", jr.get("max_wait_ms_at_recommended", 0)),
                    "q_min_paced_tpm": (res.get("gap_analysis") or {}).get("q_min_paced_tpm"),
                }
            )
        ptu = estimate_ptu_for_jobs(jobs, model=req.model, headroom_multiplier=1.2)
        return {"trace_name": trace_name, "quota_tpm": req.quota_tpm, "model": req.model, "rows": rows, "ptu": ptu}
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/replay")
def replay(req: PlanRequest, response: Response) -> dict[str, Any]:
    req_copy = req.model_copy(update={"persist_run": False, "include_schedules": True})
    return _run_plan_core(req_copy, response, persist=False)


@router.post("/ptu-estimate")
def ptu_estimate(req: PTUEstimateRequest) -> dict[str, Any]:
    try:
        if req.inline_jobs is not None:
            jobs = [Job.from_dict(j) for j in req.inline_jobs]
        elif req.trace_id:
            settings = load_settings(require_db=False)
            db = get_database(settings=settings)
            meta, jobs = load_trace_jobs(db, req.trace_id, profile_key="ptu")
            if meta is None:
                raise HTTPException(status_code=404, detail=f"Trace {req.trace_id!r} not found.")
        else:
            raise HTTPException(status_code=422, detail="Provide trace_id or inline_jobs.")
        return estimate_ptu_for_jobs(
            jobs,
            model=req.model,
            window_minutes=req.window_minutes,
            headroom_multiplier=req.headroom_multiplier,
        )
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
