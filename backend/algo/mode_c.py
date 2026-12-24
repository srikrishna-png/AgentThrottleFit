"""Mode C — Minimum Quota Q_min (TPM) for a specified AES count.

Strictly separates:
- Fixed-order traces (single-request jobs, pre_compute_ms == 0): uses proven-monotonic
  binary_search_min (C1 strict-FIFO sliding window OR C2 exact-integer token bucket).
- Multi-request / pre_compute > 0 traces: throttling can swap dynamic request order
  between concurrent jobs (verified 2-job counterexample!), so Mode C REFUSES to use
  binary search and runs a documented upward grid scan instead — honestly reporting
  "smallest passing grid value" without implying every higher quota passes.
"""

from __future__ import annotations

import time
from typing import Any, Sequence

from .providers import ProviderProfile
from .schema import require_int, require_positive_fraction
from .semantics.generic_limiters import (
    LimiterKind,
    compute_zero_wait_peak_sw,
    simulate_dynamic_multi_request,
    simulate_fixed_order,
)
from .solver import (
    binary_search_min,
    build_efficiency_comparison,
    compute_p95_ms,
    exponential_search_min,
    linear_scan_min,
)
from .workload import Job, is_fixed_order_eligible, validate_jobs_strict


def solve_mode_c(
    jobs: Sequence[Job],
    aes_count: int,
    profile: ProviderProfile,
    *,
    lo: int = 1,
    hi: int = 1_000_000,
    limiter: LimiterKind = "sliding_window_strict_fifo",
    fixed_rpm: int | None = None,
    model: str = "gpt-4o",
    short_rpm_window_ms: int | None = None,
    alpha_num: int = 1,
    alpha_den: int = 1,
    algorithm: str = "binary",
    grid_step: int = 1_000,
    compare_linear: bool = False,
    max_linear_probes: int = 2000,
    include_events: bool = False,
) -> dict[str, Any]:
    """Find minimum TPM quota Q_min (or smallest passing grid value for multi-request jobs)."""
    require_int(aes_count, "aes_count", min_value=0)
    require_int(lo, "lo", min_value=1)
    require_int(hi, "hi", min_value=lo)
    require_positive_fraction(alpha_num, alpha_den, "alpha")
    require_int(grid_step, "grid_step", min_value=1)
    assert profile.account_tokens is not None

    sorted_jobs = validate_jobs_strict(jobs)
    if not sorted_jobs:
        return {
            "mode": "C",
            "status": "EMPTY_WORKLOAD",
            "method": "none",
            "limiter": limiter,
            "q_min_paced_tpm": 0,
            "zero_wait_peak_sw_tpm": 0,
            "zero_wait_note": "Empty workload.",
            "events": [],
            "search": None,
            "comparison": None,
        }

    # Check hard structural deadline feasibility even with infinite quota
    for j in sorted_jobs:
        if j.earliest_possible_finish_ms > j.deadline_ms:
            return {
                "mode": "C",
                "status": "INFEASIBLE",
                "method": "structural_check",
                "limiter": limiter,
                "q_min_paced_tpm": None,
                "reason": (
                    f"Job {j.job_id} cannot meet deadline {j.deadline_ms}ms even with infinite quota "
                    f"(earliest unthrottled finish {j.earliest_possible_finish_ms}ms)."
                ),
                "zero_wait_peak_sw_tpm": compute_zero_wait_peak_sw(sorted_jobs, aes_count, profile),
                "events": [],
                "search": None,
                "comparison": None,
            }

    # Oversized single-request infeasibility check:
    # - Sliding window: cost > HI
    # - Token bucket: cost > alpha * HI  <=>  cost * alpha_den > HI * alpha_num
    max_req = max(
        ((req.request_id, profile.account_tokens(req)) for j in sorted_jobs for req in j.requests),
        key=lambda x: x[1],
    )
    max_req_id, max_req_cost = max_req
    if limiter == "token_bucket":
        if max_req_cost * alpha_den > hi * alpha_num:
            return {
                "mode": "C",
                "status": "INFEASIBLE",
                "method": "oversized_check",
                "limiter": limiter,
                "q_min_paced_tpm": None,
                "reason": (
                    f"Request {max_req_id} ({max_req_cost} tokens) exceeds max token-bucket burst capacity "
                    f"alpha * HI = ({alpha_num}/{alpha_den}) * {hi} = {(hi * alpha_num) // alpha_den}."
                ),
                "oversized_request_id": max_req_id,
                "oversized_cost": max_req_cost,
                "max_burst_capacity": (hi * alpha_num) // alpha_den,
                "zero_wait_peak_sw_tpm": None,
                "reference_sw_peak_tpm": compute_zero_wait_peak_sw(sorted_jobs, aes_count, profile),
                "zero_wait_note": "Two-pointer zero-wait peak applies to sliding window only, not token bucket.",
                "events": [],
                "search": None,
                "comparison": None,
            }
        effective_lo = max(lo, (max_req_cost * alpha_den + alpha_num - 1) // alpha_num)
    else:
        if max_req_cost > hi:
            return {
                "mode": "C",
                "status": "INFEASIBLE",
                "method": "oversized_check",
                "limiter": limiter,
                "q_min_paced_tpm": None,
                "reason": (
                    f"Request {max_req_id} ({max_req_cost} tokens) exceeds max 60s sliding-window quota HI={hi}."
                ),
                "oversized_request_id": max_req_id,
                "oversized_cost": max_req_cost,
                "zero_wait_peak_sw_tpm": compute_zero_wait_peak_sw(sorted_jobs, aes_count, profile),
                "zero_wait_note": "O(M) two-pointer sliding-window zero-wait peak.",
                "events": [],
                "search": None,
                "comparison": None,
            }
        effective_lo = max(lo, max_req_cost)

    sw_peak = compute_zero_wait_peak_sw(sorted_jobs, aes_count, profile)
    zero_wait_note = (
        "Exact O(M) two-pointer zero-wait sliding-window peak."
        if limiter == "sliding_window_strict_fifo"
        else "N/A for token bucket (refill/burst cap differs from sliding window); SW peak shown for reference only."
    )

    fixed_order = is_fixed_order_eligible(sorted_jobs)

    def _run_sim(q_tpm: int, *, with_events: bool = False):
        rpm_limits = profile.derive_rpm_limits(
            q_tpm,
            model=model,
            fixed_rpm=fixed_rpm,
            short_rpm_window_ms=short_rpm_window_ms,
        )
        if fixed_order:
            return simulate_fixed_order(
                sorted_jobs,
                aes_count,
                profile,
                quota_tpm=q_tpm,
                rpm_limits=rpm_limits,
                limiter=limiter,
                alpha_num=alpha_num,
                alpha_den=alpha_den,
                include_events=with_events,
            )
        return simulate_dynamic_multi_request(
            sorted_jobs,
            aes_count,
            profile,
            quota_tpm=q_tpm,
            rpm_limits=rpm_limits,
            limiter=limiter,
            alpha_num=alpha_num,
            alpha_den=alpha_den,
            include_events=with_events,
        )

    def pred(q_tpm: int) -> bool:
        return _run_sim(q_tpm, with_events=False).feasible

    if fixed_order:
        if algorithm == "exponential":
            opt = exponential_search_min(effective_lo, hi, pred)
        else:
            opt = binary_search_min(effective_lo, hi, pred)

        if opt.optimal is None:
            return {
                "mode": "C",
                "status": "INFEASIBLE",
                "method": opt.algorithm,
                "fixed_order_eligible": True,
                "limiter": limiter,
                "alpha": f"{alpha_num}/{alpha_den}",
                "q_min_paced_tpm": None,
                "derived_rpm_limits": {
                    f"{w}ms": lim
                    for w, lim in profile.derive_rpm_limits(
                        hi, model=model, fixed_rpm=fixed_rpm, short_rpm_window_ms=short_rpm_window_ms
                    )
                },
                "zero_wait_peak_sw_tpm": sw_peak if limiter == "sliding_window_strict_fifo" else None,
                "reference_sw_peak_tpm": sw_peak,
                "zero_wait_note": zero_wait_note,
                "reason": f"No quota in [{effective_lo}, {hi}] meets all deadlines under paced {limiter}.",
                "events": [],
                "search": opt.to_dict(),
                "comparison": None,
            }

        sim = _run_sim(opt.optimal, with_events=include_events)
        comp = None
        if compare_linear:
            naive = linear_scan_min(
                effective_lo, hi, pred, max_probes=max_linear_probes, true_optimal_for_extrapolation=opt.optimal
            )
            comp = build_efficiency_comparison(opt, naive)
        rpm_at_opt = profile.derive_rpm_limits(
            opt.optimal, model=model, fixed_rpm=fixed_rpm, short_rpm_window_ms=short_rpm_window_ms
        )
        return {
            "mode": "C",
            "status": "OPTIMAL_PROVEN_MONOTONIC",
            "method": opt.algorithm,
            "fixed_order_eligible": True,
            "limiter": limiter,
            "alpha": f"{alpha_num}/{alpha_den}",
            "q_min_paced_tpm": opt.optimal,
            "derived_rpm_limits": {f"{w}ms": lim for w, lim in rpm_at_opt},
            "zero_wait_peak_sw_tpm": sw_peak if limiter == "sliding_window_strict_fifo" else None,
            "reference_sw_peak_tpm": sw_peak,
            "zero_wait_note": zero_wait_note,
            "pacing_savings_vs_sw_peak_tpm": (sw_peak - opt.optimal) if limiter == "sliding_window_strict_fifo" else None,
            "label": "Minimum paced TPM quota (fixed-order trace; allows worker-held waits; does not move unshifted Mode B ceiling).",
            "makespan_ms": sim.makespan_ms,
            "throttled_requests": sim.throttled_requests,
            "max_wait_ms": sim.max_wait_ms,
            "total_wait_ms": sim.total_wait_ms,
            "search_bounds": {"lo": effective_lo, "hi": hi},
            "events": [e.to_dict() for e in sim.admission_events],
            "job_finishes": sim.job_finishes,
            "search": opt.to_dict(),
            "comparison": comp,
        }

    # Multi-request / pre_compute > 0: grid scan upward (NO binary search!)
    samples: list[float] = []
    t_start = time.perf_counter()
    first_passing: int | None = None
    grid_trace: list[dict[str, Any]] = []
    q = effective_lo
    while q <= hi:
        t0 = time.perf_counter()
        ok = pred(q)
        dt = (time.perf_counter() - t0) * 1000.0
        samples.append(dt)
        if len(grid_trace) < 200:
            grid_trace.append({"quota_tpm": q, "feasible": ok, "check_ms": round(dt, 4)})
        if ok:
            first_passing = q
            break
        if q == hi:
            break
        q = min(hi, q + grid_step)

    total_ms = (time.perf_counter() - t_start) * 1000.0
    if first_passing is None:
        return {
            "mode": "C",
            "status": "INFEASIBLE_ON_GRID",
            "method": "upward_grid_scan",
            "fixed_order_eligible": False,
            "limiter": limiter,
            "alpha": f"{alpha_num}/{alpha_den}",
            "grid_step": grid_step,
            "q_min_paced_tpm": None,
            "zero_wait_peak_sw_tpm": sw_peak if limiter == "sliding_window_strict_fifo" else None,
            "reference_sw_peak_tpm": sw_peak,
            "zero_wait_note": zero_wait_note,
            "non_monotonic_warning": (
                "Multi-request jobs (or pre_compute_ms > 0) can swap admission order when throttling "
                "delays an earlier job, so raising quota can make a job finish later. Binary search "
                "is disabled on this trace; upward grid scan found no passing value."
            ),
            "search": {
                "algorithm": "upward_grid_scan",
                "feasible_calls": len(samples),
                "total_ms": round(total_ms, 4),
                "p95_check_ms": round(compute_p95_ms(samples), 4),
                "grid_trace": grid_trace,
            },
            "events": [],
            "comparison": None,
        }

    sim = _run_sim(first_passing, with_events=include_events)
    rpm_at_opt = profile.derive_rpm_limits(
        first_passing, model=model, fixed_rpm=fixed_rpm, short_rpm_window_ms=short_rpm_window_ms
    )
    return {
        "mode": "C",
        "status": "SMALLEST_PASSING_GRID_VALUE",
        "method": "upward_grid_scan",
        "fixed_order_eligible": False,
        "limiter": limiter,
        "alpha": f"{alpha_num}/{alpha_den}",
        "grid_step": grid_step,
        "q_min_paced_tpm": first_passing,
        "derived_rpm_limits": {f"{w}ms": lim for w, lim in rpm_at_opt},
        "zero_wait_peak_sw_tpm": sw_peak if limiter == "sliding_window_strict_fifo" else None,
        "reference_sw_peak_tpm": sw_peak,
        "zero_wait_note": zero_wait_note,
        "label": (
            "Smallest passing grid value (paced; multi-request order can shift with quota — "
            "does NOT imply every higher quota passes, and does not move unshifted Mode B ceiling)."
        ),
        "non_monotonic_warning": (
            "Binary search was intentionally disabled because multi-request jobs or non-zero "
            "pre_compute_ms can reorder admission under throttling (see Edge Cases preset)."
        ),
        "makespan_ms": sim.makespan_ms,
        "throttled_requests": sim.throttled_requests,
        "max_wait_ms": sim.max_wait_ms,
        "total_wait_ms": sim.total_wait_ms,
        "search_bounds": {"lo": effective_lo, "hi": hi},
        "events": [e.to_dict() for e in sim.admission_events],
        "job_finishes": sim.job_finishes,
        "search": {
            "algorithm": "upward_grid_scan",
            "feasible_calls": len(samples),
            "total_ms": round(total_ms, 4),
            "p95_check_ms": round(compute_p95_ms(samples), 4),
            "grid_trace": grid_trace,
        },
        "comparison": None,
    }
