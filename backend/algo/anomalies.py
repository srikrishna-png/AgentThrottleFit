"""Deterministic IQR/MAD trace anomaly & max_output_tokens waste detector (no ML)."""

from __future__ import annotations

import statistics
from typing import Any, Sequence

from .workload import Job


def analyze_trace_anomalies(jobs: Sequence[Job]) -> dict[str, Any]:
    """Detect heavy-tail durations, token outliers (IQR/MAD), and max_output_tokens bloat."""
    if not jobs:
        return {"status": "CLEAN", "flag_count": 0, "summary": {}, "flags": []}

    reqs = [r for j in jobs for r in j.requests]
    durations = [j.unthrottled_duration_ms for j in jobs]
    in_toks = [r.input_tokens for r in reqs]
    out_toks = [r.output_tokens for r in reqs]
    max_outs = [r.max_output_tokens for r in reqs]

    med_dur = statistics.median(durations)
    med_in = statistics.median(in_toks)
    med_out = statistics.median(out_toks)

    def _mad_outliers(values: list[int], z_thresh: float = 3.5) -> int:
        if len(values) < 4:
            return 0
        med = statistics.median(values)
        abs_dev = [abs(v - med) for v in values]
        mad = statistics.median(abs_dev)
        if mad == 0:
            return sum(1 for v in values if v != med and abs(v - med) > max(1, med * 3))
        return sum(1 for v in values if (0.6745 * abs(v - med) / mad) > z_thresh)

    dur_outliers = _mad_outliers(durations)
    tok_outliers = _mad_outliers(in_toks)
    bloated_reqs = [
        r for r in reqs if r.output_tokens > 0 and r.max_output_tokens >= r.output_tokens * 4 and r.max_output_tokens >= 1000
    ]
    bloat_pct = (len(bloated_reqs) / len(reqs) * 100.0) if reqs else 0.0
    deadline_violations = [j for j in jobs if j.earliest_possible_finish_ms > j.deadline_ms]

    flags: list[dict[str, Any]] = []
    if deadline_violations:
        flags.append(
            {
                "severity": "critical",
                "code": "STRUCTURAL_DEADLINE_VIOLATION",
                "count": len(deadline_violations),
                "message": (
                    f"{len(deadline_violations)} job(s) exceed their own deadline even with infinite workers "
                    f"(first: {deadline_violations[0].job_id})."
                ),
            }
        )
    if bloat_pct >= 20.0:
        flags.append(
            {
                "severity": "warning",
                "code": "MAX_OUTPUT_TOKENS_BLOAT",
                "count": len(bloated_reqs),
                "message": (
                    f"{bloat_pct:.1f}% of requests set max_output_tokens >= 4x actual output "
                    "(inflates OpenAI/Azure pre-flight TPM reservations and triggers premature 429s)."
                ),
            }
        )
    if dur_outliers > 0:
        flags.append(
            {
                "severity": "info",
                "code": "DURATION_OUTLIERS",
                "count": dur_outliers,
                "message": f"{dur_outliers} job(s) flagged as duration outliers via modified Z-score (MAD).",
            }
        )
    if tok_outliers > 0:
        flags.append(
            {
                "severity": "info",
                "code": "TOKEN_OUTLIERS",
                "count": tok_outliers,
                "message": f"{tok_outliers} request(s) flagged as input-token outliers via modified Z-score (MAD).",
            }
        )

    return {
        "status": "CLEAN" if not flags else f"{len(flags)} FLAG(S)",
        "flag_count": len(flags),
        "summary": {
            "job_count": len(jobs),
            "request_count": len(reqs),
            "median_job_duration_ms": int(med_dur),
            "max_job_duration_ms": max(durations),
            "median_input_tokens": int(med_in),
            "median_output_tokens": int(med_out),
            "avg_max_output_tokens": round(sum(max_outs) / len(max_outs), 1),
            "max_tokens_bloat_pct": round(bloat_pct, 1),
        },
        "flags": flags,
    }
