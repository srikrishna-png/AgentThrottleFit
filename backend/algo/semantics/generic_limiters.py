"""Isolated deterministic rate limiters (shared by Mode C1, Mode C2, and Joint Replay).

Two proven fixed-order admission limiters:
1. Strict-FIFO Chronological Sliding Window (deque, O(M) amortized, gate s_q >= s_{q-1}).
   DO NOT reuse this proof for out-of-order, independent per-worker, multi-queue, or priority policies.
2. Exact-Integer Continuous Token Bucket (scaled integer arithmetic, zero float drift, gate s_q >= s_{q-1}).
   Wait time uses exact integer ceil ms; residual is kept and clamped only at B_scaled.

Plus:
- Dynamic multi-request worker-held simulator (for Joint Replay & Mode C grid scan —
  explicitly documents that dynamic interleaving across concurrent jobs is NOT monotonic in Q).
- O(M) two-pointer sliding-window zero-wait peak (SW ONLY — NOT valid for token buckets).
- Deliberately un-gated OOO sliding-window simulator (used by Edge Cases counterexample preset).
"""

from __future__ import annotations

import heapq
import math
from collections import deque
from dataclasses import dataclass
from typing import Any, Literal, Sequence

from ..providers import ProviderProfile
from ..schema import require_int, require_positive_fraction
from ..workload import Job, validate_jobs_strict

LimiterKind = Literal["sliding_window_strict_fifo", "token_bucket"]


@dataclass(frozen=True)
class RequestAdmissionEvent:
    job_id: str
    agent_id: str
    request_id: str
    step_idx: int
    worker_idx: int
    ready_ms: int
    admit_ms: int
    wait_ms: int
    finish_ms: int
    token_cost: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "agent_id": self.agent_id,
            "request_id": self.request_id,
            "step_idx": self.step_idx,
            "worker_idx": self.worker_idx,
            "ready_ms": self.ready_ms,
            "admit_ms": self.admit_ms,
            "wait_ms": self.wait_ms,
            "finish_ms": self.finish_ms,
            "token_cost": self.token_cost,
        }


@dataclass(frozen=True)
class LimiterSimResult:
    feasible: bool
    reason: str | None
    oversized_request_id: str | None
    makespan_ms: int
    total_wait_ms: int
    max_wait_ms: int
    throttled_requests: int
    admission_events: list[RequestAdmissionEvent]
    job_finishes: dict[str, int]
    offending_job_id: str | None


class _ExactIntTokenBucket:
    """Exact scaled-integer continuous token bucket (zero floating-point drift).

    Scale factor K = window_ms * alpha_den.
    - capacity B_scaled = quota * window_ms * alpha_num
    - refill per 1 ms R = quota * alpha_den
    - request cost c_scaled = cost * K
    """

    __slots__ = ("window_ms", "quota", "alpha_num", "alpha_den", "k", "cap", "refill", "bal", "last_t")

    def __init__(self, quota: int, window_ms: int, alpha_num: int = 1, alpha_den: int = 1) -> None:
        self.window_ms = window_ms
        self.quota = quota
        self.alpha_num = alpha_num
        self.alpha_den = alpha_den
        self.k = window_ms * alpha_den
        self.cap = quota * window_ms * alpha_num
        self.refill = quota * alpha_den
        self.bal = self.cap
        self.last_t = 0

    def can_ever_fit(self, cost: int) -> bool:
        return cost * self.k <= self.cap

    def wait_needed_at(self, t: int, cost: int) -> int:
        c_s = cost * self.k
        bal_at_t = self.bal if t <= self.last_t else min(self.cap, self.bal + (t - self.last_t) * self.refill)
        if bal_at_t >= c_s:
            return 0
        deficit = c_s - bal_at_t
        return (deficit + self.refill - 1) // self.refill

    def consume_at(self, t: int, cost: int) -> None:
        c_s = cost * self.k
        if t > self.last_t:
            self.bal = min(self.cap, self.bal + (t - self.last_t) * self.refill)
            self.last_t = t
        # Keep exact integer residual (clamped only before deduction at cap)
        self.bal -= c_s


class _SlidingWindowQueue:
    """Chronological strict-FIFO sliding window [t - window_ms + 1, t] using deque."""

    __slots__ = ("window_ms", "quota", "dq", "running")

    def __init__(self, quota: int, window_ms: int) -> None:
        self.window_ms = window_ms
        self.quota = quota
        self.dq: deque[tuple[int, int]] = deque()
        self.running = 0

    def can_ever_fit(self, cost: int) -> bool:
        return cost <= self.quota

    def _evict(self, t: int) -> None:
        cutoff = t - self.window_ms
        while self.dq and self.dq[0][0] <= cutoff:
            _, old_cost = self.dq.popleft()
            self.running -= old_cost

    def earliest_admit_time(self, t0: int, cost: int) -> int:
        """Earliest t >= t0 such that active_sum(t) + cost <= quota."""
        t = t0
        self._evict(t)
        if self.running + cost <= self.quota:
            return t
        need = self.running + cost - self.quota
        freed = 0
        for ts, old_cost in self.dq:
            freed += old_cost
            if freed >= need:
                return ts + self.window_ms
        return t

    def consume_at(self, t: int, cost: int) -> None:
        self._evict(t)
        self.dq.append((t, cost))
        self.running += cost


def _admit_dual_sw(
    t0: int,
    token_cost: int,
    tok_win: _SlidingWindowQueue,
    rpm_wins: list[_SlidingWindowQueue],
) -> int:
    """Find earliest t >= t0 passing BOTH 60s token window and all RPM windows simultaneously."""
    t = t0
    while True:
        cand = tok_win.earliest_admit_time(t, token_cost)
        for rw in rpm_wins:
            rc = rw.earliest_admit_time(cand, 1)
            if rc > cand:
                cand = rc
        if cand == t:
            return t
        t = cand


def _admit_dual_tb(
    t0: int,
    token_cost: int,
    tok_bucket: _ExactIntTokenBucket,
    rpm_buckets: list[_ExactIntTokenBucket],
) -> int:
    """Find earliest integer ms t >= t0 passing BOTH token bucket and all RPM buckets."""
    wait = tok_bucket.wait_needed_at(t0, token_cost)
    for rb in rpm_buckets:
        rw = rb.wait_needed_at(t0, 1)
        if rw > wait:
            wait = rw
    return t0 + wait


def compute_zero_wait_peak_sw(
    sorted_jobs: Sequence[Job],
    aes_count: int,
    profile: ProviderProfile,
) -> int:
    """Exact O(M) two-pointer zero-wait sliding-window 60s token peak (SW ONLY — NOT token bucket)."""
    assert profile.account_tokens is not None
    if not sorted_jobs:
        return 0
    heap = [0] * max(1, aes_count)
    heapq.heapify(heap)
    events: list[tuple[int, int]] = []
    for job in sorted_jobs:
        free_t = heapq.heappop(heap)
        cursor = max(job.arrival_ms, free_t)
        for req in job.requests:
            fire = cursor + req.pre_compute_ms
            events.append((fire, profile.account_tokens(req)))
            cursor = fire + req.model_latency_ms
        heapq.heappush(heap, cursor + job.post_compute_ms)
    events.sort(key=lambda x: x[0])

    dq: deque[tuple[int, int]] = deque()
    running = 0
    peak = 0
    w_ms = profile.token_window_ms
    for ts, tok in events:
        while dq and ts - dq[0][0] >= w_ms:
            _, old = dq.popleft()
            running -= old
        dq.append((ts, tok))
        running += tok
        if running > peak:
            peak = running
    return peak


def simulate_fixed_order(
    sorted_jobs: Sequence[Job],
    aes_count: int,
    profile: ProviderProfile,
    *,
    quota_tpm: int,
    rpm_limits: tuple[tuple[int, int], ...],
    limiter: LimiterKind = "sliding_window_strict_fifo",
    alpha_num: int = 1,
    alpha_den: int = 1,
    include_events: bool = False,
) -> LimiterSimResult:
    """Proven-monotonic strict-FIFO admission simulator for fixed-order (1-req, pre_compute=0) jobs."""
    assert profile.account_tokens is not None
    require_int(quota_tpm, "quota_tpm", min_value=1)
    require_positive_fraction(alpha_num, alpha_den, "alpha")

    if not sorted_jobs:
        return LimiterSimResult(True, None, None, 0, 0, 0, 0, [], {}, None)
    if aes_count <= 0:
        return LimiterSimResult(False, "aes_count must be >= 1", None, 0, 0, 0, 0, [], {}, sorted_jobs[0].job_id)

    if limiter == "sliding_window_strict_fifo":
        tok_sw = _SlidingWindowQueue(quota_tpm, profile.token_window_ms)
        rpm_sws = [_SlidingWindowQueue(lim, w) for w, lim in rpm_limits]
        tok_tb = None
        rpm_tbs: list[_ExactIntTokenBucket] = []
    elif limiter == "token_bucket":
        tok_sw = None
        rpm_sws = []
        tok_tb = _ExactIntTokenBucket(quota_tpm, profile.token_window_ms, alpha_num, alpha_den)
        rpm_tbs = [_ExactIntTokenBucket(lim, w, alpha_num, alpha_den) for w, lim in rpm_limits]
    else:
        raise ValueError(f"Unknown limiter: {limiter!r}.")

    heap: list[tuple[int, int]] = [(0, i) for i in range(aes_count)]
    heapq.heapify(heap)
    prev_admit_ms = 0
    events: list[RequestAdmissionEvent] = []
    job_finishes: dict[str, int] = {}
    makespan = 0
    total_wait = 0
    max_wait = 0
    throttled = 0

    for job in sorted_jobs:
        req = job.requests[0]
        cost = profile.account_tokens(req)
        if tok_sw is not None:
            if not tok_sw.can_ever_fit(cost):
                return LimiterSimResult(
                    False,
                    f"Request {req.request_id} ({cost} tokens) exceeds 60s window quota ({quota_tpm}).",
                    req.request_id,
                    0,
                    0,
                    0,
                    0,
                    events,
                    job_finishes,
                    job.job_id,
                )
            for rw in rpm_sws:
                if not rw.can_ever_fit(1):
                    return LimiterSimResult(
                        False,
                        f"Request {req.request_id} exceeds RPM window {rw.window_ms}ms limit ({rw.quota}).",
                        req.request_id,
                        0,
                        0,
                        0,
                        0,
                        events,
                        job_finishes,
                        job.job_id,
                    )
        else:
            assert tok_tb is not None
            if not tok_tb.can_ever_fit(cost):
                return LimiterSimResult(
                    False,
                    f"Request {req.request_id} ({cost} tokens) exceeds token-bucket burst cap "
                    f"({tok_tb.cap // tok_tb.k} tokens = alpha * {quota_tpm}).",
                    req.request_id,
                    0,
                    0,
                    0,
                    0,
                    events,
                    job_finishes,
                    job.job_id,
                )
            for rb in rpm_tbs:
                if not rb.can_ever_fit(1):
                    return LimiterSimResult(
                        False,
                        f"Request {req.request_id} exceeds RPM bucket burst cap ({rb.cap // rb.k}) "
                        f"for window {rb.window_ms}ms.",
                        req.request_id,
                        0,
                        0,
                        0,
                        0,
                        events,
                        job_finishes,
                        job.job_id,
                    )

        free_t, w_idx = heapq.heappop(heap)
        ready = max(job.arrival_ms, free_t)
        gate_t = max(ready, prev_admit_ms)

        if tok_sw is not None:
            admit = _admit_dual_sw(gate_t, cost, tok_sw, rpm_sws)
            tok_sw.consume_at(admit, cost)
            for rw in rpm_sws:
                rw.consume_at(admit, 1)
        else:
            assert tok_tb is not None
            admit = _admit_dual_tb(gate_t, cost, tok_tb, rpm_tbs)
            tok_tb.consume_at(admit, cost)
            for rb in rpm_tbs:
                rb.consume_at(admit, 1)

        prev_admit_ms = admit
        wait = admit - ready
        if wait > 0:
            throttled += 1
            total_wait += wait
            if wait > max_wait:
                max_wait = wait

        finish = admit + req.model_latency_ms + job.post_compute_ms
        if finish > makespan:
            makespan = finish
        heapq.heappush(heap, (finish, w_idx))
        job_finishes[job.job_id] = finish

        if include_events:
            events.append(
                RequestAdmissionEvent(
                    job_id=job.job_id,
                    agent_id=job.agent_id,
                    request_id=req.request_id,
                    step_idx=0,
                    worker_idx=w_idx,
                    ready_ms=ready,
                    admit_ms=admit,
                    wait_ms=wait,
                    finish_ms=finish,
                    token_cost=cost,
                )
            )

        if finish > job.deadline_ms:
            if not include_events:
                return LimiterSimResult(
                    False,
                    f"Job {job.job_id} finished at {finish}ms > deadline {job.deadline_ms}ms.",
                    None,
                    makespan,
                    total_wait,
                    max_wait,
                    throttled,
                    events,
                    job_finishes,
                    job.job_id,
                )

    offending = next((j.job_id for j in sorted_jobs if job_finishes[j.job_id] > j.deadline_ms), None)
    return LimiterSimResult(
        feasible=offending is None,
        reason=(
            f"Job {offending} finished at {job_finishes[offending]}ms > deadline."
            if offending is not None
            else None
        ),
        oversized_request_id=None,
        makespan_ms=makespan,
        total_wait_ms=total_wait,
        max_wait_ms=max_wait,
        throttled_requests=throttled,
        admission_events=events,
        job_finishes=job_finishes,
        offending_job_id=offending,
    )


def simulate_dynamic_multi_request(
    sorted_jobs: Sequence[Job],
    aes_count: int,
    profile: ProviderProfile,
    *,
    quota_tpm: int,
    rpm_limits: tuple[tuple[int, int], ...],
    limiter: LimiterKind = "sliding_window_strict_fifo",
    alpha_num: int = 1,
    alpha_den: int = 1,
    include_events: bool = False,
) -> LimiterSimResult:
    """Event-driven multi-request simulator where throttled waits hold AES workers continuously.

    Event order: (ready_ms, job_id, step_idx). Requests pass through a chronological
    admission gate (s_q >= s_{q-1}), which is deterministic for any given quota Q,
    but dynamic interleaving across concurrent multi-request jobs CAN be non-monotonic in Q.
    """
    assert profile.account_tokens is not None
    require_int(quota_tpm, "quota_tpm", min_value=1)
    require_positive_fraction(alpha_num, alpha_den, "alpha")

    if not sorted_jobs:
        return LimiterSimResult(True, None, None, 0, 0, 0, 0, [], {}, None)
    if aes_count <= 0:
        return LimiterSimResult(False, "aes_count must be >= 1", None, 0, 0, 0, 0, [], {}, sorted_jobs[0].job_id)

    # Pre-check oversized requests up front
    if limiter == "sliding_window_strict_fifo":
        tok_sw = _SlidingWindowQueue(quota_tpm, profile.token_window_ms)
        rpm_sws = [_SlidingWindowQueue(lim, w) for w, lim in rpm_limits]
        tok_tb = None
        rpm_tbs: list[_ExactIntTokenBucket] = []
    elif limiter == "token_bucket":
        tok_sw = None
        rpm_sws = []
        tok_tb = _ExactIntTokenBucket(quota_tpm, profile.token_window_ms, alpha_num, alpha_den)
        rpm_tbs = [_ExactIntTokenBucket(lim, w, alpha_num, alpha_den) for w, lim in rpm_limits]
    else:
        raise ValueError(f"Unknown limiter: {limiter!r}.")

    for job in sorted_jobs:
        for req in job.requests:
            cost = profile.account_tokens(req)
            if tok_sw is not None:
                if not tok_sw.can_ever_fit(cost):
                    return LimiterSimResult(
                        False,
                        f"Request {req.request_id} ({cost} tokens) exceeds 60s window quota ({quota_tpm}).",
                        req.request_id,
                        0,
                        0,
                        0,
                        0,
                        [],
                        {},
                        job.job_id,
                    )
                for rw in rpm_sws:
                    if not rw.can_ever_fit(1):
                        return LimiterSimResult(
                            False,
                            f"Request {req.request_id} exceeds RPM limit ({rw.quota}) for {rw.window_ms}ms.",
                            req.request_id,
                            0,
                            0,
                            0,
                            0,
                            [],
                            {},
                            job.job_id,
                        )
            else:
                assert tok_tb is not None
                if not tok_tb.can_ever_fit(cost):
                    return LimiterSimResult(
                        False,
                        f"Request {req.request_id} ({cost} tokens) exceeds token-bucket burst cap "
                        f"({tok_tb.cap // tok_tb.k}).",
                        req.request_id,
                        0,
                        0,
                        0,
                        0,
                        [],
                        {},
                        job.job_id,
                    )
                for rb in rpm_tbs:
                    if not rb.can_ever_fit(1):
                        return LimiterSimResult(
                            False,
                            f"Request {req.request_id} exceeds RPM bucket burst cap ({rb.cap // rb.k}).",
                            req.request_id,
                            0,
                            0,
                            0,
                            0,
                            [],
                            {},
                            job.job_id,
                        )

    jobs_by_id = {j.job_id: j for j in sorted_jobs}
    next_job_idx = 0
    free_workers: list[tuple[int, int]] = [(0, i) for i in range(aes_count)]
    heapq.heapify(free_workers)
    # Ready queue of in-flight job steps: (ready_ms, job_id, step_idx, worker_idx)
    ready_heap: list[tuple[int, str, int, int]] = []

    def _fill_workers(up_to_ms: int | None) -> None:
        nonlocal next_job_idx
        while free_workers and next_job_idx < len(sorted_jobs):
            job = sorted_jobs[next_job_idx]
            free_t, w_idx = free_workers[0]
            start_t = max(job.arrival_ms, free_t)
            if up_to_ms is not None and ready_heap and start_t > ready_heap[0][0]:
                break
            heapq.heappop(free_workers)
            next_job_idx += 1
            first_ready = start_t + job.requests[0].pre_compute_ms
            heapq.heappush(ready_heap, (first_ready, job.job_id, 0, w_idx))

    prev_admit_ms = 0
    events: list[RequestAdmissionEvent] = []
    job_finishes: dict[str, int] = {}
    makespan = 0
    total_wait = 0
    max_wait = 0
    throttled = 0

    while next_job_idx < len(sorted_jobs) or ready_heap:
        # Start waiting jobs whose earliest worker-start precedes the next ready request
        _fill_workers(ready_heap[0][0] if ready_heap else None)
        if not ready_heap:
            _fill_workers(None)
        ready_ms, job_id, step_idx, w_idx = heapq.heappop(ready_heap)
        job = jobs_by_id[job_id]
        req = job.requests[step_idx]
        cost = profile.account_tokens(req)

        gate_t = max(ready_ms, prev_admit_ms)
        if tok_sw is not None:
            admit = _admit_dual_sw(gate_t, cost, tok_sw, rpm_sws)
            tok_sw.consume_at(admit, cost)
            for rw in rpm_sws:
                rw.consume_at(admit, 1)
        else:
            assert tok_tb is not None
            admit = _admit_dual_tb(gate_t, cost, tok_tb, rpm_tbs)
            tok_tb.consume_at(admit, cost)
            for rb in rpm_tbs:
                rb.consume_at(admit, 1)

        prev_admit_ms = admit
        wait = admit - ready_ms
        if wait > 0:
            throttled += 1
            total_wait += wait
            if wait > max_wait:
                max_wait = wait
        req_finish = admit + req.model_latency_ms
        if include_events:
            events.append(
                RequestAdmissionEvent(
                    job_id=job_id,
                    agent_id=job.agent_id,
                    request_id=req.request_id,
                    step_idx=step_idx,
                    worker_idx=w_idx,
                    ready_ms=ready_ms,
                    admit_ms=admit,
                    wait_ms=wait,
                    finish_ms=req_finish,
                    token_cost=cost,
                )
            )

        if step_idx + 1 < len(job.requests):
            next_ready = req_finish + job.requests[step_idx + 1].pre_compute_ms
            heapq.heappush(ready_heap, (next_ready, job_id, step_idx + 1, w_idx))
        else:
            job_finish = req_finish + job.post_compute_ms
            job_finishes[job_id] = job_finish
            if job_finish > makespan:
                makespan = job_finish
            heapq.heappush(free_workers, (job_finish, w_idx))

    offending = next((j.job_id for j in sorted_jobs if job_finishes[j.job_id] > j.deadline_ms), None)
    return LimiterSimResult(
        feasible=offending is None,
        reason=(
            f"Job {offending} finished at {job_finishes[offending]}ms > deadline."
            if offending is not None
            else None
        ),
        oversized_request_id=None,
        makespan_ms=makespan,
        total_wait_ms=total_wait,
        max_wait_ms=max_wait,
        throttled_requests=throttled,
        admission_events=events,
        job_finishes=job_finishes,
        offending_job_id=offending,
    )


def simulate_workload(
    sorted_jobs: Sequence[Job],
    aes_count: int,
    profile: ProviderProfile,
    *,
    quota_tpm: int,
    rpm_limits: tuple[tuple[int, int], ...],
    limiter: LimiterKind = "sliding_window_strict_fifo",
    alpha_num: int = 1,
    alpha_den: int = 1,
    include_events: bool = False,
) -> LimiterSimResult:
    """Dispatch cleanly to fixed-order or dynamic multi-request simulator."""
    if all(len(j.requests) == 1 and j.requests[0].pre_compute_ms == 0 for j in sorted_jobs):
        return simulate_fixed_order(
            sorted_jobs,
            aes_count,
            profile,
            quota_tpm=quota_tpm,
            rpm_limits=rpm_limits,
            limiter=limiter,
            alpha_num=alpha_num,
            alpha_den=alpha_den,
            include_events=include_events,
        )
    return simulate_dynamic_multi_request(
        sorted_jobs,
        aes_count,
        profile,
        quota_tpm=quota_tpm,
        rpm_limits=rpm_limits,
        limiter=limiter,
        alpha_num=alpha_num,
        alpha_den=alpha_den,
        include_events=include_events,
    )


def simulate_sw_ooo_non_monotonic(
    arrivals: Sequence[int],
    costs: Sequence[int],
    window_ms: int,
    quota: int,
) -> list[int]:
    """Deliberately UN-GATED out-of-order sliding window (counterexample demonstration ONLY).

    Omits s_j >= s_{j-1}, allowing later requests to slip into earlier gaps and break monotonicity.
    """
    admitted: list[tuple[int, int]] = []
    starts: list[int] = []
    for arr, cost in zip(arrivals, costs):
        if cost > quota:
            raise ValueError("Request cost exceeds quota.")
        t = arr
        while True:
            # Check all windows starting or ending across [t, t + window_ms)
            ok = True
            check_points = sorted({t} | {ts for ts, _ in admitted if t <= ts < t + window_ms})
            for cp in check_points:
                occ = sum(c for ts, c in admitted if ts <= cp and cp - ts < window_ms) + cost
                if occ > quota:
                    ok = False
                    break
            if ok:
                admitted.append((t, cost))
                starts.append(t)
                break
            t += 1
    return starts


def monthly_quota_cost_note(tpm: int, rpm: int, *, usd_per_1k_tpm_month: float = 0.0) -> float:
    return round((tpm / 1000.0) * usd_per_1k_tpm_month, 2)
