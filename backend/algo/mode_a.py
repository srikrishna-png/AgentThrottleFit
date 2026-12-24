"""Mode A — Minimum AES concurrency under deterministic FIFO dispatch (heapq min-heap).

Explicit policy note: solves exact minimum AES count for fixed FIFO ordering
(arrival_ms, job_id) across identical independent workers — NOT NP-hard global
optimal scheduling across arbitrary reorderings.
"""

from __future__ import annotations

import heapq
import math
from dataclasses import dataclass
from typing import Any, Sequence

from .solver import binary_search_min, build_efficiency_comparison, exponential_search_min, linear_scan_min
from .workload import AESConfig, Job, validate_jobs_strict


@dataclass(frozen=True)
class ModeAScheduleEntry:
    job_id: str
    agent_id: str
    worker_idx: int
    arrival_ms: int
    start_ms: int
    finish_ms: int
    deadline_ms: int
    met_deadline: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "agent_id": self.agent_id,
            "worker_idx": self.worker_idx,
            "arrival_ms": self.arrival_ms,
            "start_ms": self.start_ms,
            "finish_ms": self.finish_ms,
            "deadline_ms": self.deadline_ms,
            "met_deadline": self.met_deadline,
        }


def simulate_mode_a(
    sorted_jobs: Sequence[Job],
    aes_count: int,
    *,
    include_schedule: bool = False,
) -> tuple[bool, int, list[ModeAScheduleEntry]]:
    """Simulate unthrottled FIFO dispatch on `aes_count` AES workers.

    Returns (all_deadlines_met, makespan_ms, schedule_entries).
    """
    if not sorted_jobs:
        return True, 0, []
    if aes_count <= 0:
        return False, 0, []

    heap: list[tuple[int, int]] = [(0, i) for i in range(aes_count)]
    heapq.heapify(heap)
    entries: list[ModeAScheduleEntry] = []
    all_ok = True
    makespan = 0

    for job in sorted_jobs:
        free_t, w_idx = heapq.heappop(heap)
        start = job.arrival_ms if job.arrival_ms > free_t else free_t
        finish = start + job.unthrottled_duration_ms
        met = finish <= job.deadline_ms
        if not met:
            all_ok = False
            if not include_schedule:
                return False, finish, []
        if finish > makespan:
            makespan = finish
        heapq.heappush(heap, (finish, w_idx))
        if include_schedule:
            entries.append(
                ModeAScheduleEntry(
                    job_id=job.job_id,
                    agent_id=job.agent_id,
                    worker_idx=w_idx,
                    arrival_ms=job.arrival_ms,
                    start_ms=start,
                    finish_ms=finish,
                    deadline_ms=job.deadline_ms,
                    met_deadline=met,
                )
            )
    return all_ok, makespan, entries


def solve_mode_a(
    jobs: Sequence[Job],
    *,
    aes_config: AESConfig | None = None,
    hi_override: int | None = None,
    algorithm: str = "binary",
    compare_linear: bool = True,
    max_linear_probes: int = 2000,
    include_schedule: bool = True,
) -> dict[str, Any]:
    """Find minimum AES concurrency C_min so all jobs meet deadlines under FIFO dispatch."""
    cfg = aes_config or AESConfig()
    sorted_jobs = validate_jobs_strict(jobs)

    if not sorted_jobs:
        return {
            "mode": "A",
            "status": "EMPTY_WORKLOAD",
            "policy": "FIFO dispatch (arrival_ms, job_id) — not global optimal scheduling",
            "c_min_aes": 0,
            "min_sandboxes": 0,
            "naive_lower_bound_aes": 0,
            "search_bounds": {"lo": 0, "hi": 0},
            "makespan_ms": 0,
            "offending_jobs": [],
            "schedule": [],
            "search": None,
            "comparison": None,
        }

    # Exact structural infeasibility: single job exceeds its own deadline even with infinite workers
    offending = [
        {
            "job_id": j.job_id,
            "arrival_ms": j.arrival_ms,
            "unthrottled_duration_ms": j.unthrottled_duration_ms,
            "earliest_finish_ms": j.earliest_possible_finish_ms,
            "deadline_ms": j.deadline_ms,
            "overshoot_ms": j.earliest_possible_finish_ms - j.deadline_ms,
        }
        for j in sorted_jobs
        if j.earliest_possible_finish_ms > j.deadline_ms
    ]
    total_dur = sum(j.unthrottled_duration_ms for j in sorted_jobs)
    max_window = max(1, max(j.deadline_ms - j.arrival_ms for j in sorted_jobs))
    max_span = max(1, max(j.deadline_ms for j in sorted_jobs) - min(j.arrival_ms for j in sorted_jobs))
    naive_lb = max(1, math.ceil(total_dur / max_span))
    lo = 1
    hi = len(sorted_jobs) if hi_override is None else max(1, hi_override)

    if offending:
        return {
            "mode": "A",
            "status": "INFEASIBLE",
            "policy": "FIFO dispatch (arrival_ms, job_id) — not global optimal scheduling",
            "c_min_aes": None,
            "min_sandboxes": None,
            "naive_lower_bound_aes": naive_lb,
            "naive_underestimates": True,
            "search_bounds": {"lo": lo, "hi": hi},
            "makespan_ms": None,
            "offending_jobs": offending[:25],
            "reason": (
                f"{len(offending)} job(s) violate their own deadline even with infinite AES workers "
                f"(first: {offending[0]['job_id']} needs {offending[0]['unthrottled_duration_ms']} ms, "
                f"exceeds deadline by {offending[0]['overshoot_ms']} ms)."
            ),
            "schedule": [],
            "search": None,
            "comparison": None,
        }

    def pred(c: int) -> bool:
        ok, _, _ = simulate_mode_a(sorted_jobs, c, include_schedule=False)
        return ok

    if algorithm == "exponential":
        opt = exponential_search_min(lo, hi, pred)
    else:
        opt = binary_search_min(lo, hi, pred)

    if opt.optimal is None:
        return {
            "mode": "A",
            "status": "INFEASIBLE",
            "policy": "FIFO dispatch (arrival_ms, job_id) — not global optimal scheduling",
            "c_min_aes": None,
            "min_sandboxes": None,
            "naive_lower_bound_aes": naive_lb,
            "search_bounds": {"lo": lo, "hi": hi},
            "makespan_ms": None,
            "offending_jobs": [],
            "reason": f"No AES count in [{lo}, {hi}] satisfies all deadlines.",
            "schedule": [],
            "search": opt.to_dict(),
            "comparison": None,
        }

    _, makespan, schedule = simulate_mode_a(sorted_jobs, opt.optimal, include_schedule=include_schedule)
    comp = None
    if compare_linear:
        naive = linear_scan_min(lo, hi, pred, max_probes=max_linear_probes, true_optimal_for_extrapolation=opt.optimal)
        comp = build_efficiency_comparison(opt, naive)

    return {
        "mode": "A",
        "status": "OPTIMAL",
        "policy": "FIFO dispatch (arrival_ms, job_id) — not global optimal scheduling",
        "c_min_aes": opt.optimal,
        "min_sandboxes": cfg.aes_to_sandboxes(opt.optimal),
        "naive_lower_bound_aes": naive_lb,
        "naive_max_window_note": f"total_dur={total_dur}ms, max_span={max_span}ms, max_job_window={max_window}ms",
        "naive_underestimates": naive_lb < opt.optimal,
        "search_bounds": {"lo": lo, "hi": hi},
        "makespan_ms": makespan,
        "offending_jobs": [],
        "schedule": [e.to_dict() for e in schedule],
        "search": opt.to_dict(),
        "comparison": comp,
    }
