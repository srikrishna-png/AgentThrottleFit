"""Safe Operating Range Planner — intersects Modes A & B, runs mandatory Joint Replay,
and splits gap-closing quotas honestly into Q_min_envelope vs Q_min_paced.
"""

from __future__ import annotations

import time
from typing import Any, Sequence

from .mode_a import solve_mode_a
from .mode_b import build_mode_b_envelope, compute_q_min_envelope, detect_fifo_bunching_anomaly, solve_mode_b
from .mode_c import solve_mode_c
from .providers import get_admission_profile
from .semantics.generic_limiters import LimiterKind, simulate_workload
from .workload import AESConfig, Job, validate_jobs_strict


def plan_safe_range(
    jobs: Sequence[Job],
    *,
    profile_id: str = "openai_preflight",
    quota_tpm: int = 100_000,
    fixed_rpm: int | None = 500,
    model: str = "gpt-4o",
    short_rpm_window_ms: int | None = None,
    limiter: LimiterKind = "sliding_window_strict_fifo",
    alpha_num: int = 1,
    alpha_den: int = 1,
    q_search_lo: int = 1,
    q_search_hi: int = 1_000_000,
    grid_step: int = 1_000,
    aes_config: AESConfig | None = None,
    usd_per_sandbox_month: float = 15.0,
    usd_per_1k_tpm_month: float = 0.0,
    include_schedules: bool = True,
    max_subrange_scan: int = 200,
) -> dict[str, Any]:
    """Compute [C_min, C_max], run mandatory Final Joint Combined Replay, and close gaps honestly."""
    t0 = time.perf_counter()
    cfg = aes_config or AESConfig()
    profile = get_admission_profile(profile_id)
    sorted_jobs = validate_jobs_strict(jobs)

    if not sorted_jobs:
        return {
            "status": "EMPTY_WORKLOAD",
            "provider": profile.to_metadata(),
            "c_min_aes": 0,
            "c_max_aes": 0,
            "joint_replay": None,
            "mode_a": solve_mode_a([], aes_config=cfg),
            "mode_b": solve_mode_b([], profile, quota_tpm=quota_tpm, fixed_rpm=fixed_rpm, model=model),
            "algo_ms": round((time.perf_counter() - t0) * 1000.0, 4),
        }

    # Pre-flight vs actual usage comparison summary (no future leakage into admission!)
    actual_total_tokens = sum(r.input_tokens + r.output_tokens for j in sorted_jobs for r in j.requests)
    assert profile.account_tokens is not None
    accounted_total_tokens = sum(profile.account_tokens(r) for j in sorted_jobs for r in j.requests)
    inflation_pct = (
        ((accounted_total_tokens - actual_total_tokens) / actual_total_tokens * 100.0)
        if actual_total_tokens > 0
        else 0.0
    )

    mode_a = solve_mode_a(sorted_jobs, aes_config=cfg, include_schedule=include_schedules)
    mode_b = solve_mode_b(
        sorted_jobs,
        profile,
        quota_tpm=quota_tpm,
        fixed_rpm=fixed_rpm,
        model=model,
        short_rpm_window_ms=short_rpm_window_ms,
    )
    envelope = build_mode_b_envelope(sorted_jobs, profile, short_rpm_window_ms=short_rpm_window_ms)

    # Hard structural infeasibility from Mode A
    if mode_a["status"] == "INFEASIBLE":
        return {
            "status": "INFEASIBLE",
            "reason": mode_a["reason"],
            "provider": profile.to_metadata(),
            "limiter": limiter,
            "alpha": f"{alpha_num}/{alpha_den}",
            "c_min_aes": None,
            "c_max_aes": mode_b["c_max_aes"],
            "joint_replay": None,
            "gap_analysis": None,
            "accounting_gap": {
                "actual_tokens_total": actual_total_tokens,
                "provider_accounted_total": accounted_total_tokens,
                "preflight_vs_actual_pct": round(inflation_pct, 2),
            },
            "mode_a": mode_a,
            "mode_b": mode_b,
            "mode_c": None,
            "cost_summary": None,
            "algo_ms": round((time.perf_counter() - t0) * 1000.0, 4),
        }

    c_min = mode_a["c_min_aes"]
    c_max = mode_b["c_max_aes"]
    rpm_at_q = profile.derive_rpm_limits(
        quota_tpm, model=model, fixed_rpm=fixed_rpm, short_rpm_window_ms=short_rpm_window_ms
    )

    def _joint_check(c: int, *, with_events: bool = False):
        return simulate_workload(
            sorted_jobs,
            c,
            profile,
            quota_tpm=quota_tpm,
            rpm_limits=rpm_at_q,
            limiter=limiter,
            alpha_num=alpha_num,
            alpha_den=alpha_den,
            include_events=with_events,
        )

    joint_replay: dict[str, Any]
    gap_analysis: dict[str, Any] | None = None
    mode_c_res: dict[str, Any] | None = None
    recommended_c: int | None = None

    if c_min > c_max:
        # Overconstrained gap: report BOTH closed-form Q_min_envelope AND paced Mode C Q_min_paced!
        status = "GAP_REQUIRES_Q"
        q_env = compute_q_min_envelope(
            envelope,
            c_min,
            profile,
            model=model,
            fixed_rpm=fixed_rpm,
            short_rpm_window_ms=short_rpm_window_ms,
        )
        mode_c_res = solve_mode_c(
            sorted_jobs,
            c_min,
            profile,
            lo=q_search_lo,
            hi=q_search_hi,
            limiter=limiter,
            fixed_rpm=fixed_rpm,
            model=model,
            short_rpm_window_ms=short_rpm_window_ms,
            alpha_num=alpha_num,
            alpha_den=alpha_den,
            grid_step=grid_step,
            include_events=include_schedules,
        )
        jc_min = _joint_check(c_min, with_events=include_schedules)
        joint_replay = {
            "checked_counts": [c_min],
            "at_c_min_feasible": jc_min.feasible,
            "at_c_min_reason": jc_min.reason,
            "throttled_requests_at_c_min": jc_min.throttled_requests,
            "max_wait_ms_at_c_min": jc_min.max_wait_ms,
            "makespan_ms_at_c_min": jc_min.makespan_ms,
            "events": [e.to_dict() for e in jc_min.admission_events],
        }
        gap_analysis = {
            "aes_gap": c_min - c_max,
            "q_min_envelope": q_env,
            "q_min_paced_tpm": mode_c_res["q_min_paced_tpm"],
            "q_min_paced_status": mode_c_res["status"],
            "q_min_paced_label": mode_c_res.get("label"),
            "delta_envelope_tpm": (
                max(0, q_env["q_min_envelope_tpm"] - quota_tpm)
                if q_env["q_min_envelope_tpm"] is not None
                else None
            ),
            "delta_paced_tpm": (
                max(0, mode_c_res["q_min_paced_tpm"] - quota_tpm)
                if mode_c_res["q_min_paced_tpm"] is not None
                else None
            ),
        }
        recommended_c = c_min
    else:
        # C_min <= C_max — MUST run Final Joint Combined Replay (Mode A ignored throttle; Mode B ignored deadlines)
        jc_min = _joint_check(c_min, with_events=include_schedules)
        jc_max = _joint_check(c_max, with_events=False) if c_max != c_min else jc_min

        if jc_min.feasible:
            status = "JOINTLY_VALID"
            recommended_c = c_min
            joint_replay = {
                "checked_counts": [c_min, c_max] if c_max != c_min else [c_min],
                "smallest_passing_c": c_min,
                "at_c_min_feasible": True,
                "at_c_max_feasible": jc_max.feasible,
                "throttled_requests_at_c_min": jc_min.throttled_requests,
                "max_wait_ms_at_c_min": jc_min.max_wait_ms,
                "makespan_ms_at_c_min": jc_min.makespan_ms,
                "events": [e.to_dict() for e in jc_min.admission_events],
            }
        else:
            # Scan inside [c_min, c_max] to find smallest passing c if one exists
            scan_hi = min(c_max, c_min + max_subrange_scan - 1)
            smallest_passing: int | None = None
            checked: list[dict[str, Any]] = [{"aes_count": c_min, "feasible": False, "reason": jc_min.reason}]
            passing_sim = None
            for cand in range(c_min + 1, scan_hi + 1):
                sim_c = _joint_check(cand, with_events=(include_schedules and smallest_passing is None))
                checked.append({"aes_count": cand, "feasible": sim_c.feasible, "reason": sim_c.reason})
                if sim_c.feasible:
                    smallest_passing = cand
                    passing_sim = sim_c
                    break
            if smallest_passing is None and c_max > scan_hi and jc_max.feasible:
                smallest_passing = c_max
                passing_sim = _joint_check(c_max, with_events=include_schedules)
                checked.append({"aes_count": c_max, "feasible": True, "reason": None})

            if smallest_passing is not None and passing_sim is not None:
                status = "JOINTLY_VALID_SUBRANGE"
                recommended_c = smallest_passing
                joint_replay = {
                    "checked_counts": [item["aes_count"] for item in checked],
                    "scan_details": checked,
                    "scan_capped": c_max > scan_hi,
                    "smallest_passing_c": smallest_passing,
                    "at_c_min_feasible": False,
                    "at_c_max_feasible": jc_max.feasible,
                    "throttled_requests_at_recommended": passing_sim.throttled_requests,
                    "max_wait_ms_at_recommended": passing_sim.max_wait_ms,
                    "makespan_ms_at_recommended": passing_sim.makespan_ms,
                    "events": [e.to_dict() for e in passing_sim.admission_events],
                    "note": (
                        f"C_min={c_min} missed deadlines under throttling, but C={smallest_passing} "
                        "passed joint replay inside [C_min, C_max]."
                    ),
                }
            else:
                status = "JOINTLY_INFEASIBLE_UNDER_QUOTA"
                recommended_c = c_min
                mode_c_res = solve_mode_c(
                    sorted_jobs,
                    c_min,
                    profile,
                    lo=q_search_lo,
                    hi=q_search_hi,
                    limiter=limiter,
                    fixed_rpm=fixed_rpm,
                    model=model,
                    short_rpm_window_ms=short_rpm_window_ms,
                    alpha_num=alpha_num,
                    alpha_den=alpha_den,
                    grid_step=grid_step,
                    include_events=include_schedules,
                )
                joint_replay = {
                    "checked_counts": [item["aes_count"] for item in checked],
                    "scan_details": checked,
                    "scan_capped": c_max > scan_hi,
                    "smallest_passing_c": None,
                    "at_c_min_feasible": False,
                    "at_c_max_feasible": jc_max.feasible,
                    "throttled_requests_at_c_min": jc_min.throttled_requests,
                    "max_wait_ms_at_c_min": jc_min.max_wait_ms,
                    "makespan_ms_at_c_min": jc_min.makespan_ms,
                    "events": [e.to_dict() for e in jc_min.admission_events],
                    "note": (
                        "C_min <= C_max individually, yet throttling pushed finish times past deadlines "
                        "across the tested range. Mode C computed Q_min_paced."
                    ),
                }
                gap_analysis = {
                    "aes_gap": 0,
                    "q_min_envelope": compute_q_min_envelope(
                        envelope,
                        c_min,
                        profile,
                        model=model,
                        fixed_rpm=fixed_rpm,
                        short_rpm_window_ms=short_rpm_window_ms,
                    ),
                    "q_min_paced_tpm": mode_c_res["q_min_paced_tpm"],
                    "q_min_paced_status": mode_c_res["status"],
                    "q_min_paced_label": mode_c_res.get("label"),
                    "delta_paced_tpm": (
                        max(0, mode_c_res["q_min_paced_tpm"] - quota_tpm)
                        if mode_c_res["q_min_paced_tpm"] is not None
                        else None
                    ),
                }

    # Cost of overprovisioning: compare recommended_c vs naive peak (all jobs concurrent)
    naive_peak_aes = len(sorted_jobs)
    rec_sandboxes = cfg.aes_to_sandboxes(recommended_c or 0)
    naive_sandboxes = cfg.aes_to_sandboxes(naive_peak_aes)
    cost_summary = {
        "recommended_aes": recommended_c,
        "recommended_sandboxes": rec_sandboxes,
        "naive_peak_sandboxes": naive_sandboxes,
        "sandboxes_saved_vs_peak": max(0, naive_sandboxes - rec_sandboxes),
        "monthly_usd_recommended_sandboxes": round(rec_sandboxes * usd_per_sandbox_month, 2),
        "monthly_usd_naive_sandboxes": round(naive_sandboxes * usd_per_sandbox_month, 2),
        "monthly_usd_saved_sandboxes": round(max(0, naive_sandboxes - rec_sandboxes) * usd_per_sandbox_month, 2),
        "monthly_usd_configured_quota": round((quota_tpm / 1000.0) * usd_per_1k_tpm_month, 2),
    }

    fifo_diag = None
    if len(sorted_jobs) <= 200:
        fifo_diag = detect_fifo_bunching_anomaly(
            sorted_jobs,
            profile,
            window_ms=profile.token_window_ms,
            quota_tokens=quota_tpm,
            max_workers=min(20, len(sorted_jobs)),
        )

    return {
        "status": status,
        "provider": profile.to_metadata(),
        "model": model,
        "quota_tpm_60s": quota_tpm,
        "rpm_limits": {f"{w}ms": lim for w, lim in rpm_at_q},
        "limiter": limiter,
        "alpha": f"{alpha_num}/{alpha_den}",
        "aes_config": {"aes_per_sandbox": cfg.aes_per_sandbox, "max_inflight_requests": cfg.max_inflight_requests},
        "c_min_aes": c_min,
        "c_max_aes": c_max,
        "recommended_aes": recommended_c,
        "accounting_gap": {
            "actual_tokens_total": actual_total_tokens,
            "provider_accounted_total": accounted_total_tokens,
            "preflight_vs_actual_pct": round(inflation_pct, 2),
        },
        "joint_replay": joint_replay,
        "gap_analysis": gap_analysis,
        "cost_summary": cost_summary,
        "fifo_bunching_diag": fifo_diag,
        "mode_a": mode_a,
        "mode_b": mode_b,
        "mode_c": mode_c_res,
        "algo_ms": round((time.perf_counter() - t0) * 1000.0, 4),
    }
