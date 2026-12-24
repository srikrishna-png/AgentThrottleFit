"""Mode B — Conservative Safe Concurrency Ceiling (Unshifted Timing Assumption).

Computes per-agent sliding-window maxima t_i(w) (60s TPM window ONLY!) and r_i(w)
(60s RPM + optional 1s/10s burst RPM windows ONLY) from each agent's unthrottled
original trace timing. Uses separate top-c sets S^T_{c,w} and S^R_{c,w} with
pre-sorted prefix sums: O(N log N) precompute, O(W_count) per binary-search probe.

Also provides a separate FIFO Bunching Anomaly diagnostic showing why raw FIFO
sliding-window feasibility is non-monotonic in worker count c.
"""

from __future__ import annotations

import math
from collections import defaultdict, deque
from dataclasses import dataclass
from typing import Any, Sequence

from .providers import ProviderProfile
from .semantics import azure_ptu
from .solver import binary_search_max, build_efficiency_comparison, linear_scan_max
from .workload import Job, validate_jobs_strict


def _max_sliding_window_sum(events: list[tuple[int, int]], window_ms: int) -> int:
    """Given sorted (timestamp_ms, value) events, return max sum in any [t, t + window_ms)."""
    if not events:
        return 0
    dq: deque[tuple[int, int]] = deque()
    running = 0
    best = 0
    for ts, val in events:
        while dq and ts - dq[0][0] >= window_ms:
            _, old_val = dq.popleft()
            running -= old_val
        dq.append((ts, val))
        running += val
        if running > best:
            best = running
    return best


def _extract_agent_windows(
    sorted_jobs: Sequence[Job],
    profile: ProviderProfile,
    rpm_windows_ms: tuple[int, ...],
) -> tuple[list[str], dict[int, list[int]], list[int]]:
    """Extract unthrottled per-agent token (60s ONLY) & request sliding-window maxima."""
    assert profile.account_tokens is not None
    tok_events_by_agent: dict[str, list[tuple[int, int]]] = defaultdict(list)
    req_events_by_agent: dict[str, list[tuple[int, int]]] = defaultdict(list)
    agent_ids_set: set[str] = set()

    for job in sorted_jobs:
        agent_ids_set.add(job.agent_id)
        cursor = job.arrival_ms
        for req in job.requests:
            fire_ms = cursor + req.pre_compute_ms
            tok_events_by_agent[job.agent_id].append((fire_ms, profile.account_tokens(req)))
            req_events_by_agent[job.agent_id].append((fire_ms, 1))
            cursor = fire_ms + req.model_latency_ms

    agent_ids = sorted(agent_ids_set)
    tok_peaks: list[int] = []
    rpm_peaks_by_w: dict[int, list[int]] = {w: [] for w in rpm_windows_ms}

    for aid in agent_ids:
        t_ev = sorted(tok_events_by_agent[aid], key=lambda x: x[0])
        r_ev = sorted(req_events_by_agent[aid], key=lambda x: x[0])
        tok_peaks.append(_max_sliding_window_sum(t_ev, profile.token_window_ms))
        for w in rpm_windows_ms:
            rpm_peaks_by_w[w].append(_max_sliding_window_sum(r_ev, w))

    return agent_ids, rpm_peaks_by_w, tok_peaks


def _prefix_sums_desc(values: list[int]) -> list[int]:
    """Return prefix sums of descending-sorted values (index c gives sum of top c)."""
    desc = sorted(values, reverse=True)
    pref = [0]
    acc = 0
    for v in desc:
        acc += v
        pref.append(acc)
    return pref


def _envelope_sum(prefix_desc: list[int], c: int) -> int:
    """Sum of top-c values (clamped cleanly to available agents; if c > N, repeat? No: max N)."""
    if c <= 0:
        return 0
    if c >= len(prefix_desc):
        return prefix_desc[-1]
    return prefix_desc[c]


def _min_tpm_for_rpm_requirement(
    required_rpm: int,
    window_ms: int,
    rpm_per_1k_tpm: int,
    *,
    full_window_ms: int = 60_000,
) -> int:
    """Exact smallest TPM >= 1 such that derived Azure RPM limit for window_ms >= required_rpm."""
    if required_rpm <= 1:
        return 1
    # Derive condition:
    # rpm_60 = max(1, (tpm * rpm_per_1k_tpm) // 1000)
    # burst_rpm = max(1, ceil(rpm_60 * window_ms / full_window_ms)) >= required_rpm
    # Need rpm_60 * window_ms > (required_rpm - 1) * full_window_ms
    if window_ms == full_window_ms:
        needed_rpm_60 = required_rpm
    else:
        needed_rpm_60 = ((required_rpm - 1) * full_window_ms) // window_ms + 1
    # Need (tpm * rpm_per_1k_tpm) // 1000 >= needed_rpm_60
    return max(1, (needed_rpm_60 * 1000 + rpm_per_1k_tpm - 1) // rpm_per_1k_tpm)


@dataclass
class ModeBEnvelope:
    agent_ids: list[str]
    token_window_ms: int
    rpm_windows_ms: tuple[int, ...]
    token_prefix_desc: list[int]
    rpm_prefix_desc: dict[int, list[int]]

    def token_envelope(self, c: int) -> int:
        return _envelope_sum(self.token_prefix_desc, c)

    def rpm_envelope(self, c: int, window_ms: int) -> int:
        return _envelope_sum(self.rpm_prefix_desc[window_ms], c)


def build_mode_b_envelope(
    jobs: Sequence[Job],
    profile: ProviderProfile,
    *,
    short_rpm_window_ms: int | None = None,
) -> ModeBEnvelope:
    sorted_jobs = validate_jobs_strict(jobs)
    if profile.supports_short_rpm_burst:
        burst_w = short_rpm_window_ms or profile.default_short_rpm_window_ms
        rpm_ws = (60_000,) if burst_w == 60_000 else (60_000, burst_w)
    else:
        rpm_ws = (60_000,)
    agent_ids, rpm_peaks, tok_peaks = _extract_agent_windows(sorted_jobs, profile, rpm_ws)
    return ModeBEnvelope(
        agent_ids=agent_ids,
        token_window_ms=profile.token_window_ms,
        rpm_windows_ms=rpm_ws,
        token_prefix_desc=_prefix_sums_desc(tok_peaks),
        rpm_prefix_desc={w: _prefix_sums_desc(vals) for w, vals in rpm_peaks.items()},
    )


def compute_q_min_envelope(
    envelope: ModeBEnvelope,
    aes_count: int,
    profile: ProviderProfile,
    *,
    model: str = "gpt-4o",
    fixed_rpm: int | None = None,
    short_rpm_window_ms: int | None = None,
) -> dict[str, Any]:
    """Closed-form Mode B inverse: smallest TPM guaranteeing C_max(TPM) >= aes_count.

    NOTE: 60s TPM is ONLY compared against 60s token envelope (never 1s/10s token peaks!).
    """
    e_tok = envelope.token_envelope(aes_count)
    e_rpm = {w: envelope.rpm_envelope(aes_count, w) for w in envelope.rpm_windows_ms}
    if profile.rpm_coupled_to_tpm:
        mcfg = azure_ptu.get_model_ptu_config(model)
        burst_w = short_rpm_window_ms or profile.default_short_rpm_window_ms
        implied = [e_tok]
        rpm_breakdown: dict[str, Any] = {}
        for w, req_peak in e_rpm.items():
            needed = _min_tpm_for_rpm_requirement(req_peak, w, mcfg.rpm_per_1k_tpm)
            implied.append(needed)
            rpm_breakdown[f"{w}ms"] = {"peak_requests": req_peak, "implied_min_tpm": needed}
        q_env = max(1, max(implied))
        return {
            "q_min_envelope_tpm": q_env,
            "token_peak_60s": e_tok,
            "rpm_coupled_to_tpm": True,
            "rpm_per_1k_tpm": mcfg.rpm_per_1k_tpm,
            "rpm_breakdown": rpm_breakdown,
            "short_rpm_window_ms": burst_w,
            "binding_resource": "tokens_60s" if q_env == e_tok else "proportional_rpm",
            "label": "Mode B unshifted timing-envelope inverse (guarantees C_max(Q) >= C_min under unshifted timing).",
        }

    # OpenAI: independent RPM
    rpm_feasible = fixed_rpm is None or e_rpm[60_000] <= fixed_rpm
    return {
        "q_min_envelope_tpm": max(1, e_tok) if rpm_feasible else None,
        "token_peak_60s": e_tok,
        "rpm_coupled_to_tpm": False,
        "rpm_feasible": rpm_feasible,
        "rpm_peak_60s": e_rpm[60_000],
        "fixed_rpm": fixed_rpm,
        "binding_resource": "tokens_60s" if rpm_feasible else "fixed_rpm_exceeded",
        "label": (
            "Mode B unshifted timing-envelope inverse (TPM over 60s window only; independent RPM)."
            if rpm_feasible
            else f"Unshifted RPM peak ({e_rpm[60_000]}) exceeds fixed RPM ({fixed_rpm}); raising TPM alone cannot close Mode B."
        ),
    }


def solve_mode_b(
    jobs: Sequence[Job],
    profile: ProviderProfile,
    *,
    quota_tpm: int,
    fixed_rpm: int | None = None,
    model: str = "gpt-4o",
    short_rpm_window_ms: int | None = None,
    hi_override: int | None = None,
    compare_linear: bool = True,
    max_linear_probes: int = 2000,
) -> dict[str, Any]:
    """Find Conservative Safe Concurrency Ceiling C_max (ceil-mid) over AES count."""
    envelope = build_mode_b_envelope(jobs, profile, short_rpm_window_ms=short_rpm_window_ms)
    n_agents = len(envelope.agent_ids)
    if n_agents == 0:
        return {
            "mode": "B",
            "status": "EMPTY_WORKLOAD",
            "label": "Conservative Safe Concurrency Ceiling (Unshifted Timing Assumption)",
            "c_max_aes": 0,
            "search_bounds": {"lo": 0, "hi": 0},
            "search": None,
            "comparison": None,
        }

    # Resolve TPM & RPM limits (60s TPM ONLY; short windows RPM ONLY)
    rpm_limits = profile.derive_rpm_limits(
        quota_tpm,
        model=model,
        fixed_rpm=fixed_rpm,
        short_rpm_window_ms=short_rpm_window_ms,
    )
    rpm_limit_map = dict(rpm_limits)

    def pred(c: int) -> bool:
        if envelope.token_envelope(c) > quota_tpm:
            return False
        for w, lim in rpm_limit_map.items():
            if envelope.rpm_envelope(c, w) > lim:
                return False
        return True

    lo = 1
    hi = n_agents if hi_override is None else max(1, min(hi_override, n_agents))
    opt = binary_search_max(lo, hi, pred)

    comp = None
    if compare_linear:
        naive = linear_scan_max(lo, hi, pred, max_probes=max_linear_probes, true_optimal_for_extrapolation=opt.optimal)
        comp = build_efficiency_comparison(opt, naive)

    if opt.optimal is None:
        return {
            "mode": "B",
            "status": "INFEASIBLE",
            "label": "Conservative Safe Concurrency Ceiling (Unshifted Timing Assumption)",
            "c_max_aes": 0,
            "agent_count": n_agents,
            "quota_tpm_60s": quota_tpm,
            "rpm_limits": {f"{w}ms": lim for w, lim in rpm_limits},
            "token_peak_1_agent": envelope.token_envelope(1),
            "rpm_peak_1_agent": {f"{w}ms": envelope.rpm_envelope(1, w) for w in envelope.rpm_windows_ms},
            "reason": "Even 1 AES agent exceeds the configured 60s TPM or RPM envelope.",
            "search_bounds": {"lo": lo, "hi": hi},
            "search": opt.to_dict(),
            "comparison": comp,
        }

    return {
        "mode": "B",
        "status": "OPTIMAL",
        "label": "Conservative Safe Concurrency Ceiling (Unshifted Timing Assumption)",
        "assumption": (
            "Computed per-agent over sliding windows on unthrottled original trace timing. "
            "Assumes timing does not shift due to queuing, throttling, or retries."
        ),
        "c_max_aes": opt.optimal,
        "agent_count": n_agents,
        "quota_tpm_60s": quota_tpm,
        "rpm_limits": {f"{w}ms": lim for w, lim in rpm_limits},
        "binding_at_c_max": {
            "tokens_60s": envelope.token_envelope(opt.optimal),
            "rpm": {f"{w}ms": envelope.rpm_envelope(opt.optimal, w) for w in envelope.rpm_windows_ms},
        },
        "at_c_max_plus_1": (
            None
            if opt.optimal >= n_agents
            else {
                "tokens_60s": envelope.token_envelope(opt.optimal + 1),
                "rpm": {f"{w}ms": envelope.rpm_envelope(opt.optimal + 1, w) for w in envelope.rpm_windows_ms},
            }
        ),
        "search_bounds": {"lo": lo, "hi": hi},
        "search": opt.to_dict(),
        "comparison": comp,
    }


def detect_fifo_bunching_anomaly(
    jobs: Sequence[Job],
    profile: ProviderProfile,
    *,
    window_ms: int,
    quota_tokens: int,
    max_workers: int | None = None,
) -> dict[str, Any]:
    """Diagnostic ONLY (never the Mode B solver): detect non-monotonic FIFO sliding-window pockets.

    Example counterexample: arr=[0,0,0,11], dur=[15,20,1,1], tok=[10,10,55,55], W=10, Q=100
    yields c=1: False (110), c=2: False (110), c=3: True (75).
    """
    import heapq

    sorted_jobs = validate_jobs_strict(jobs)
    assert profile.account_tokens is not None
    limit_c = min(max_workers or len(sorted_jobs), len(sorted_jobs))
    outcomes: list[dict[str, Any]] = []
    seen_false = False
    anomalies: list[dict[str, Any]] = []

    for c in range(1, limit_c + 1):
        heap = [0] * c
        heapq.heapify(heap)
        events: list[tuple[int, int]] = []
        for job in sorted_jobs:
            free_t = heapq.heappop(heap)
            start = max(job.arrival_ms, free_t)
            cursor = start
            for req in job.requests:
                fire = cursor + req.pre_compute_ms
                events.append((fire, profile.account_tokens(req)))
                cursor = fire + req.model_latency_ms
            finish = cursor + job.post_compute_ms
            heapq.heappush(heap, finish)
        events.sort(key=lambda x: x[0])
        peak = _max_sliding_window_sum(events, window_ms)
        ok = peak <= quota_tokens
        if not ok:
            seen_false = True
        elif seen_false:
            anomalies.append({"aes_count": c, "peak_tokens": peak, "quota_tokens": quota_tokens})
        outcomes.append({"aes_count": c, "peak_tokens": peak, "feasible": ok})

    return {
        "window_ms": window_ms,
        "quota_tokens": quota_tokens,
        "has_anomaly": len(anomalies) > 0,
        "anomaly_count": len(anomalies),
        "anomalies": anomalies,
        "outcomes": outcomes,
        "note": (
            "FIFO queueing delay can shift requests into/out of sliding windows, making raw FIFO "
            "quota feasibility non-monotonic in worker count c. Mode B uses the conservative "
            "unshifted envelope instead."
        ),
    }
