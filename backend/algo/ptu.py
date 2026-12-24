"""Thin wrapper around the separate model_specific_ptu_estimator (NOT admission sim)."""

from __future__ import annotations

from typing import Any, Sequence

from .semantics.azure_ptu import list_model_configs, model_specific_ptu_estimator
from .workload import Job, validate_jobs_strict


def estimate_ptu_for_jobs(
    jobs: Sequence[Job],
    *,
    model: str = "gpt-4o",
    window_minutes: float | None = None,
    headroom_multiplier: float = 1.0,
) -> dict[str, Any]:
    """Run model_specific_ptu_estimator over all requests in a job trace."""
    sorted_jobs = validate_jobs_strict(jobs)
    reqs = [r for j in sorted_jobs for r in j.requests]
    if window_minutes is None:
        if not sorted_jobs:
            window_minutes = 1.0
        else:
            span_ms = max(j.deadline_ms for j in sorted_jobs) - min(j.arrival_ms for j in sorted_jobs)
            window_minutes = max(1.0, span_ms / 60_000.0)
    return model_specific_ptu_estimator(
        reqs,
        model=model,
        window_minutes=window_minutes,
        headroom_multiplier=headroom_multiplier,
    )


def get_ptu_models() -> list[dict[str, Any]]:
    return [
        {
            "model": c.model,
            "version": c.version,
            "confidence": c.confidence,
            "rpm_per_1k_tpm": c.rpm_per_1k_tpm,
            "input_weight": c.input_weight,
            "output_weight": c.output_weight,
            "cached_input_weight": c.cached_input_weight,
            "tokens_per_ptu": c.tokens_per_ptu,
            "min_ptu": c.min_ptu,
            "ptu_step": c.ptu_step,
            "monthly_usd_per_ptu": c.monthly_usd_per_ptu,
            "cache_policy": c.cache_policy,
        }
        for c in list_model_configs()
    ]
