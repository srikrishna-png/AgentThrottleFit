"""Shared Binary Search on Answer (BSOA) engine, Exponential, Linear, p95, and certificates."""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Literal


def compute_p95_ms(samples_ms: list[float]) -> float:
    """Nearest-rank p95 latency in milliseconds."""
    if not samples_ms:
        return 0.0
    ordered = sorted(samples_ms)
    idx = max(0, math.ceil(0.95 * len(ordered)) - 1)
    return ordered[idx]


@dataclass
class TraceStep:
    step: int
    lo: int
    mid: int
    hi: int
    feasible: bool
    check_ms: float
    eliminated_count: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "step": self.step,
            "lo": self.lo,
            "mid": self.mid,
            "hi": self.hi,
            "feasible": self.feasible,
            "check_ms": round(self.check_ms, 4),
            "eliminated_count": self.eliminated_count,
        }


@dataclass
class BoundaryCertificate:
    direction: Literal["min", "max"]
    lo: int
    hi: int
    optimal_value: int | None
    optimal_feasible: bool
    adjacent_value: int | None
    adjacent_feasible: bool | None
    verified: bool
    reason: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "direction": self.direction,
            "lo": self.lo,
            "hi": self.hi,
            "optimal_value": self.optimal_value,
            "optimal_feasible": self.optimal_feasible,
            "adjacent_value": self.adjacent_value,
            "adjacent_feasible": self.adjacent_feasible,
            "verified": self.verified,
            "reason": self.reason,
        }


@dataclass
class SearchResult:
    algorithm: str
    direction: Literal["min", "max"]
    lo: int
    hi: int
    optimal: int | None
    feasible_calls: int
    total_ms: float
    p95_check_ms: float
    solves_per_sec: float
    extrapolated: bool = False
    estimated_full_calls: int | None = None
    estimated_full_ms: float | None = None
    trace: list[TraceStep] = field(default_factory=list)
    certificate: BoundaryCertificate | None = None

    def to_dict(self, *, include_trace: bool = True) -> dict[str, Any]:
        data: dict[str, Any] = {
            "algorithm": self.algorithm,
            "direction": self.direction,
            "lo": self.lo,
            "hi": self.hi,
            "optimal": self.optimal,
            "feasible_calls": self.feasible_calls,
            "total_ms": round(self.total_ms, 4),
            "p95_check_ms": round(self.p95_check_ms, 4),
            "solves_per_sec": round(self.solves_per_sec, 2),
            "extrapolated": self.extrapolated,
            "estimated_full_calls": self.estimated_full_calls,
            "estimated_full_ms": round(self.estimated_full_ms, 4) if self.estimated_full_ms is not None else None,
            "certificate": self.certificate.to_dict() if self.certificate else None,
        }
        if include_trace:
            data["trace"] = [t.to_dict() for t in self.trace]
        return data


def _timed_check(predicate: Callable[[int], bool], value: int, samples: list[float]) -> tuple[bool, float]:
    t0 = time.perf_counter()
    ok = bool(predicate(value))
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    samples.append(elapsed_ms)
    return ok, elapsed_ms


def _build_certificate(
    direction: Literal["min", "max"],
    lo: int,
    hi: int,
    optimal: int | None,
    predicate: Callable[[int], bool],
) -> BoundaryCertificate:
    if optimal is None:
        return BoundaryCertificate(
            direction=direction,
            lo=lo,
            hi=hi,
            optimal_value=None,
            optimal_feasible=False,
            adjacent_value=None,
            adjacent_feasible=None,
            verified=True,
            reason=f"No feasible value exists in [{lo}, {hi}].",
        )
    opt_ok = bool(predicate(optimal))
    if direction == "min":
        if optimal == lo:
            return BoundaryCertificate(
                direction=direction,
                lo=lo,
                hi=hi,
                optimal_value=optimal,
                optimal_feasible=opt_ok,
                adjacent_value=None,
                adjacent_feasible=None,
                verified=opt_ok,
                reason=f"feasible({optimal}) = {opt_ok}; at lower bound LO={lo}.",
            )
        adj = optimal - 1
        adj_ok = bool(predicate(adj))
        verified = opt_ok and (not adj_ok)
        return BoundaryCertificate(
            direction=direction,
            lo=lo,
            hi=hi,
            optimal_value=optimal,
            optimal_feasible=opt_ok,
            adjacent_value=adj,
            adjacent_feasible=adj_ok,
            verified=verified,
            reason=f"feasible({optimal}) = {opt_ok} and feasible({adj}) = {adj_ok}.",
        )
    # direction == "max"
    if optimal == hi:
        return BoundaryCertificate(
            direction=direction,
            lo=lo,
            hi=hi,
            optimal_value=optimal,
            optimal_feasible=opt_ok,
            adjacent_value=None,
            adjacent_feasible=None,
            verified=opt_ok,
            reason=f"feasible({optimal}) = {opt_ok}; at upper bound HI={hi}.",
        )
    adj = optimal + 1
    adj_ok = bool(predicate(adj))
    verified = opt_ok and (not adj_ok)
    return BoundaryCertificate(
        direction=direction,
        lo=lo,
        hi=hi,
        optimal_value=optimal,
        optimal_feasible=opt_ok,
        adjacent_value=adj,
        adjacent_feasible=adj_ok,
        verified=verified,
        reason=f"feasible({optimal}) = {opt_ok} and feasible({adj}) = {adj_ok}.",
    )


def binary_search_min(
    lo: int,
    hi: int,
    predicate: Callable[[int], bool],
    *,
    record_trace: bool = True,
    verify_cert: bool = True,
) -> SearchResult:
    """Find smallest x in [lo, hi] with predicate(x) == True (floor-mid invariant).

    Assumes F, F, ..., T, T monotonicity.
    """
    if lo > hi:
        raise ValueError(f"Invalid search bounds: lo={lo} > hi={hi}.")
    samples: list[float] = []
    trace: list[TraceStep] = []
    t_start = time.perf_counter()

    cur_lo, cur_hi = lo, hi
    step = 0
    while cur_lo < cur_hi:
        mid = (cur_lo + cur_hi) // 2
        ok, elapsed = _timed_check(predicate, mid, samples)
        step += 1
        if ok:
            eliminated = cur_hi - mid
            if record_trace:
                trace.append(TraceStep(step, cur_lo, mid, cur_hi, True, elapsed, eliminated))
            cur_hi = mid
        else:
            eliminated = mid - cur_lo + 1
            if record_trace:
                trace.append(TraceStep(step, cur_lo, mid, cur_hi, False, elapsed, eliminated))
            cur_lo = mid + 1

    # Confirm final candidate (handles case where predicate(hi) is False)
    final_ok, elapsed = _timed_check(predicate, cur_lo, samples)
    step += 1
    if record_trace:
        trace.append(TraceStep(step, cur_lo, cur_lo, cur_hi, final_ok, elapsed, 0))

    optimal = cur_lo if final_ok else None
    total_ms = (time.perf_counter() - t_start) * 1000.0
    sps = (1000.0 / total_ms) if total_ms > 0 else 0.0
    cert = _build_certificate("min", lo, hi, optimal, predicate) if verify_cert else None
    return SearchResult(
        algorithm="binary_search_min",
        direction="min",
        lo=lo,
        hi=hi,
        optimal=optimal,
        feasible_calls=len(samples),
        total_ms=total_ms,
        p95_check_ms=compute_p95_ms(samples),
        solves_per_sec=sps,
        trace=trace,
        certificate=cert,
    )


def binary_search_max(
    lo: int,
    hi: int,
    predicate: Callable[[int], bool],
    *,
    record_trace: bool = True,
    verify_cert: bool = True,
) -> SearchResult:
    """Find largest x in [lo, hi] with predicate(x) == True (ceil-mid invariant).

    Assumes T, T, ..., F, F monotonicity.
    """
    if lo > hi:
        raise ValueError(f"Invalid search bounds: lo={lo} > hi={hi}.")
    samples: list[float] = []
    trace: list[TraceStep] = []
    t_start = time.perf_counter()

    cur_lo, cur_hi = lo, hi
    step = 0
    while cur_lo < cur_hi:
        mid = (cur_lo + cur_hi + 1) // 2
        ok, elapsed = _timed_check(predicate, mid, samples)
        step += 1
        if ok:
            eliminated = mid - cur_lo
            if record_trace:
                trace.append(TraceStep(step, cur_lo, mid, cur_hi, True, elapsed, eliminated))
            cur_lo = mid
        else:
            eliminated = cur_hi - mid + 1
            if record_trace:
                trace.append(TraceStep(step, cur_lo, mid, cur_hi, False, elapsed, eliminated))
            cur_hi = mid - 1

    final_ok, elapsed = _timed_check(predicate, cur_lo, samples)
    step += 1
    if record_trace:
        trace.append(TraceStep(step, cur_lo, cur_lo, cur_hi, final_ok, elapsed, 0))

    optimal = cur_lo if final_ok else None
    total_ms = (time.perf_counter() - t_start) * 1000.0
    sps = (1000.0 / total_ms) if total_ms > 0 else 0.0
    cert = _build_certificate("max", lo, hi, optimal, predicate) if verify_cert else None
    return SearchResult(
        algorithm="binary_search_max",
        direction="max",
        lo=lo,
        hi=hi,
        optimal=optimal,
        feasible_calls=len(samples),
        total_ms=total_ms,
        p95_check_ms=compute_p95_ms(samples),
        solves_per_sec=sps,
        trace=trace,
        certificate=cert,
    )


def exponential_search_min(
    lo: int,
    hi: int,
    predicate: Callable[[int], bool],
    *,
    record_trace: bool = True,
    verify_cert: bool = True,
) -> SearchResult:
    """Galloping + binary search for smallest feasible x in [lo, hi] (O(log(x* - lo + 1)))."""
    if lo > hi:
        raise ValueError(f"Invalid search bounds: lo={lo} > hi={hi}.")
    samples: list[float] = []
    trace: list[TraceStep] = []
    t_start = time.perf_counter()

    ok0, elapsed0 = _timed_check(predicate, lo, samples)
    step = 1
    if record_trace:
        trace.append(TraceStep(step, lo, lo, hi, ok0, elapsed0, hi - lo if ok0 else 1))
    if ok0:
        total_ms = (time.perf_counter() - t_start) * 1000.0
        cert = _build_certificate("min", lo, hi, lo, predicate) if verify_cert else None
        return SearchResult(
            algorithm="exponential_search_min",
            direction="min",
            lo=lo,
            hi=hi,
            optimal=lo,
            feasible_calls=len(samples),
            total_ms=total_ms,
            p95_check_ms=compute_p95_ms(samples),
            solves_per_sec=(1000.0 / total_ms) if total_ms > 0 else 0.0,
            trace=trace,
            certificate=cert,
        )

    offset = 1
    prev = lo
    cur_hi = hi
    while True:
        cand = min(hi, lo + offset)
        ok, elapsed = _timed_check(predicate, cand, samples)
        step += 1
        if record_trace:
            trace.append(TraceStep(step, prev + 1, cand, hi, ok, elapsed, 0))
        if ok:
            cur_hi = cand
            break
        if cand == hi:
            total_ms = (time.perf_counter() - t_start) * 1000.0
            cert = _build_certificate("min", lo, hi, None, predicate) if verify_cert else None
            return SearchResult(
                algorithm="exponential_search_min",
                direction="min",
                lo=lo,
                hi=hi,
                optimal=None,
                feasible_calls=len(samples),
                total_ms=total_ms,
                p95_check_ms=compute_p95_ms(samples),
                solves_per_sec=(1000.0 / total_ms) if total_ms > 0 else 0.0,
                trace=trace,
                certificate=cert,
            )
        prev = cand
        offset *= 2

    cur_lo = prev + 1
    while cur_lo < cur_hi:
        mid = (cur_lo + cur_hi) // 2
        ok, elapsed = _timed_check(predicate, mid, samples)
        step += 1
        if ok:
            if record_trace:
                trace.append(TraceStep(step, cur_lo, mid, cur_hi, True, elapsed, cur_hi - mid))
            cur_hi = mid
        else:
            if record_trace:
                trace.append(TraceStep(step, cur_lo, mid, cur_hi, False, elapsed, mid - cur_lo + 1))
            cur_lo = mid + 1

    total_ms = (time.perf_counter() - t_start) * 1000.0
    cert = _build_certificate("min", lo, hi, cur_lo, predicate) if verify_cert else None
    return SearchResult(
        algorithm="exponential_search_min",
        direction="min",
        lo=lo,
        hi=hi,
        optimal=cur_lo,
        feasible_calls=len(samples),
        total_ms=total_ms,
        p95_check_ms=compute_p95_ms(samples),
        solves_per_sec=(1000.0 / total_ms) if total_ms > 0 else 0.0,
        trace=trace,
        certificate=cert,
    )


def linear_scan_min(
    lo: int,
    hi: int,
    predicate: Callable[[int], bool],
    *,
    max_probes: int = 5000,
    record_trace: bool = False,
    true_optimal_for_extrapolation: int | None = None,
) -> SearchResult:
    """Naive upward linear scan lo, lo+1, ... with optional probe cap & conservative extrapolation."""
    if lo > hi:
        raise ValueError(f"Invalid search bounds: lo={lo} > hi={hi}.")
    samples: list[float] = []
    trace: list[TraceStep] = []
    t_start = time.perf_counter()

    optimal: int | None = None
    extrapolated = False
    est_calls: int | None = None
    est_ms: float | None = None
    limit = min(hi, lo + max_probes - 1)

    for idx, x in enumerate(range(lo, limit + 1), start=1):
        ok, elapsed = _timed_check(predicate, x, samples)
        if record_trace and len(trace) < 250:
            trace.append(TraceStep(idx, x, x, hi, ok, elapsed, 0 if ok else 1))
        if ok:
            optimal = x
            break

    total_ms = (time.perf_counter() - t_start) * 1000.0
    if optimal is None and limit < hi:
        extrapolated = True
        avg_ms = (total_ms / len(samples)) if samples else 0.0
        target = true_optimal_for_extrapolation if true_optimal_for_extrapolation is not None else hi
        est_calls = max(len(samples), target - lo + 1)
        est_ms = avg_ms * est_calls

    return SearchResult(
        algorithm="linear_scan_min",
        direction="min",
        lo=lo,
        hi=hi,
        optimal=optimal,
        feasible_calls=len(samples),
        total_ms=total_ms,
        p95_check_ms=compute_p95_ms(samples),
        solves_per_sec=(1000.0 / total_ms) if total_ms > 0 else 0.0,
        extrapolated=extrapolated,
        estimated_full_calls=est_calls,
        estimated_full_ms=est_ms,
        trace=trace,
    )


def linear_scan_max(
    lo: int,
    hi: int,
    predicate: Callable[[int], bool],
    *,
    max_probes: int = 5000,
    record_trace: bool = False,
    true_optimal_for_extrapolation: int | None = None,
) -> SearchResult:
    """Naive downward linear scan hi, hi-1, ... with optional probe cap."""
    if lo > hi:
        raise ValueError(f"Invalid search bounds: lo={lo} > hi={hi}.")
    samples: list[float] = []
    trace: list[TraceStep] = []
    t_start = time.perf_counter()

    optimal: int | None = None
    extrapolated = False
    est_calls: int | None = None
    est_ms: float | None = None
    floor = max(lo, hi - max_probes + 1)

    for idx, x in enumerate(range(hi, floor - 1, -1), start=1):
        ok, elapsed = _timed_check(predicate, x, samples)
        if record_trace and len(trace) < 250:
            trace.append(TraceStep(idx, lo, x, x, ok, elapsed, 0 if ok else 1))
        if ok:
            optimal = x
            break

    total_ms = (time.perf_counter() - t_start) * 1000.0
    if optimal is None and floor > lo:
        extrapolated = True
        avg_ms = (total_ms / len(samples)) if samples else 0.0
        target = true_optimal_for_extrapolation if true_optimal_for_extrapolation is not None else lo
        est_calls = max(len(samples), hi - target + 1)
        est_ms = avg_ms * est_calls

    return SearchResult(
        algorithm="linear_scan_max",
        direction="max",
        lo=lo,
        hi=hi,
        optimal=optimal,
        feasible_calls=len(samples),
        total_ms=total_ms,
        p95_check_ms=compute_p95_ms(samples),
        solves_per_sec=(1000.0 / total_ms) if total_ms > 0 else 0.0,
        extrapolated=extrapolated,
        estimated_full_calls=est_calls,
        estimated_full_ms=est_ms,
        trace=trace,
    )


def verify_monotonicity(
    values: list[int],
    predicate: Callable[[int], bool],
    expected_direction: Literal["min", "max"],
) -> dict[str, Any]:
    """Verify F...FT...T ('min') or T...TF...F ('max') across ordered candidate values."""
    outcomes = [(x, bool(predicate(x))) for x in values]
    violations: list[dict[str, Any]] = []
    seen_transition = False
    transition_value: int | None = None

    for idx, (x, ok) in enumerate(outcomes):
        if expected_direction == "min":
            if ok and not seen_transition:
                seen_transition = True
                transition_value = x
            elif not ok and seen_transition:
                violations.append({"index": idx, "value": x, "expected": True, "actual": False})
        else:
            if not ok and not seen_transition:
                seen_transition = True
                transition_value = x
            elif ok and seen_transition:
                violations.append({"index": idx, "value": x, "expected": False, "actual": True})

    return {
        "is_monotonic": len(violations) == 0,
        "expected_direction": expected_direction,
        "transition_value": transition_value,
        "violations": violations,
        "outcomes": [{"value": x, "feasible": ok} for x, ok in outcomes],
    }


def build_efficiency_comparison(opt_result: SearchResult, naive_result: SearchResult) -> dict[str, Any]:
    naive_calls = naive_result.estimated_full_calls if naive_result.extrapolated else naive_result.feasible_calls
    opt_calls = opt_result.feasible_calls
    naive_ms = naive_result.estimated_full_ms if naive_result.extrapolated else naive_result.total_ms
    reduction_pct = ((naive_calls - opt_calls) / naive_calls * 100.0) if naive_calls and naive_calls > 0 else 0.0
    speedup_checks = (naive_calls / opt_calls) if naive_calls and opt_calls > 0 else 0.0
    speedup_time = (naive_ms / opt_result.total_ms) if naive_ms and opt_result.total_ms > 0 else 0.0
    return {
        "optimized_algorithm": opt_result.algorithm,
        "optimized_calls": opt_calls,
        "naive_calls": naive_calls,
        "naive_extrapolated": naive_result.extrapolated,
        "check_reduction_pct": round(reduction_pct, 3),
        "check_speedup_x": round(speedup_checks, 2),
        "time_speedup_x": round(speedup_time, 2),
        "note": (
            "Linear beats binary only when optimal sits immediately adjacent to a tight LO/HI bound; "
            "exponential search stays fast in both regimes."
            if opt_calls > (naive_calls or 0)
            else "Binary search cuts feasibility probes logarithmically across the search range."
        ),
    }
