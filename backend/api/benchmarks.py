"""Benchmarks and Edge Cases / Proofs API routes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..algo.edge_cases import build_presets, run_all_presets, run_fuzz_suite, run_preset
from ..algo.generator import generate_trace
from ..algo.mode_c import solve_mode_c
from ..algo.providers import get_admission_profile

ROOT = Path(__file__).resolve().parents[2]
RESULTS_JSON = ROOT / "benchmarks" / "results.json"
CHARTS_DIR = ROOT / "benchmarks" / "charts"
ALLOWED_CHARTS = {"calls_vs_range", "time_vs_range", "position_invariance"}

router = APIRouter(prefix="/api", tags=["benchmarks-and-proofs"])


class LiveMiniBenchRequest(BaseModel):
    num_events: int = Field(default=500, ge=20, le=3_000)
    range_hi: int = Field(default=50_000, ge=500, le=200_000)
    aes_count: int = Field(default=20, ge=1, le=200)


class PresetRunRequest(BaseModel):
    preset_id: str | None = None


class FuzzRequest(BaseModel):
    num_cases: int = Field(default=100, ge=10, le=500)
    seed: int = 42


@router.get("/benchmarks/latest")
def latest_benchmark() -> dict[str, Any]:
    if not RESULTS_JSON.exists():
        raise HTTPException(status_code=404, detail="benchmarks/results.json not found.")
    return json.loads(RESULTS_JSON.read_text(encoding="utf-8"))


@router.get("/benchmarks/charts/{chart_name}")
def benchmark_chart(chart_name: str):
    if chart_name not in ALLOWED_CHARTS:
        raise HTTPException(status_code=404, detail="Unknown chart name.")
    path = CHARTS_DIR / f"{chart_name}.png"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Chart {chart_name}.png not found.")
    return FileResponse(path, media_type="image/png")


@router.post("/benchmarks/run")
def run_live_mini_benchmark(req: LiveMiniBenchRequest) -> dict[str, Any]:
    jobs = generate_trace(num_jobs=req.num_events, num_agents=max(5, req.num_events // 10), kind="fixed_order_burst", seed=99)
    prof = get_admission_profile("openai_preflight")
    res = solve_mode_c(
        jobs,
        req.aes_count,
        prof,
        lo=1,
        hi=req.range_hi,
        fixed_rpm=100_000,
        limiter="sliding_window_strict_fifo",
        algorithm="binary",
        compare_linear=True,
        max_linear_probes=400,
    )
    return {"num_events": req.num_events, "range_hi": req.range_hi, "result": res}


@router.get("/edge-cases")
def list_edge_cases() -> dict[str, Any]:
    return {"presets": [{"preset_id": k, **v} for k, v in build_presets().items()]}


@router.post("/edge-cases/run")
def execute_edge_cases(req: PresetRunRequest) -> dict[str, Any]:
    if req.preset_id:
        try:
            return {"result": run_preset(req.preset_id)}
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
    return run_all_presets()


@router.post("/edge-cases/fuzz")
def execute_fuzz(req: FuzzRequest) -> dict[str, Any]:
    return run_fuzz_suite(num_cases=req.num_cases, seed=req.seed)
