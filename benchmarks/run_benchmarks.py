"""Reproducible benchmark suite for AgentThrottleFit — 3 separate search-variable suites.

Suite A: Mode A (AES concurrency, heapq FIFO) on M=50,000 events.
Suite B: Mode B (Conservative Safe Concurrency Ceiling, prefix sums) on M=50,000 events.
Suite C: Mode C1 (Strict-FIFO sliding window, TPM quota [1, 1,000,000]) at 1% / 50% / 99%.

Uses 1 warmup + 5 timed runs averaged per case. Outputs benchmarks/results.json,
3 Matplotlib PNG charts under benchmarks/charts/, and docs/BENCHMARK_REPORT.md.
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.algo.mode_a import simulate_mode_a
from backend.algo.mode_b import build_mode_b_envelope
from backend.algo.providers import get_admission_profile
from backend.algo.semantics.generic_limiters import simulate_fixed_order
from backend.algo.solver import binary_search_max, binary_search_min, exponential_search_min, linear_scan_max, linear_scan_min
from backend.algo.workload import Job, JobRequest

OUT_JSON = ROOT / "benchmarks" / "results.json"
CHART_DIR = ROOT / "benchmarks" / "charts"
REPORT_MD = ROOT / "docs" / "BENCHMARK_REPORT.md"

M_EVENTS = 50_000
SPAN_MS = 300_000  # 5 minutes
RUNS = 5
LINEAR_CAP = 500


def _build_balanced_trace(
    *,
    num_events: int,
    tokens_per_event: int,
    latency_ms: int = 100,
    num_agents: int = 5000,
    deadline_slack_ms: int = 2_000,
) -> list[Job]:
    """Uniform 50k stream with no single-request shortcut so Q_min scales cleanly with workload."""
    jobs: list[Job] = []
    for i in range(num_events):
        arr = (i * SPAN_MS) // num_events
        jobs.append(
            Job(
                job_id=f"b_{i:05d}",
                agent_id=f"ag_{i % num_agents:05d}",
                arrival_ms=arr,
                deadline_ms=SPAN_MS + latency_ms + deadline_slack_ms,
                requests=(
                    JobRequest(
                        request_id=f"br_{i:05d}",
                        pre_compute_ms=0,
                        model_latency_ms=latency_ms,
                        input_tokens=tokens_per_event,
                        estimated_input_tokens=tokens_per_event,
                        output_tokens=0,
                        max_output_tokens=tokens_per_event,
                    ),
                ),
            )
        )
    return jobs


def _avg_search(fn, runs: int = RUNS):
    # 1 warmup
    fn()
    results = [fn() for _ in range(runs)]
    last = results[-1]
    return {
        "optimal": last.optimal,
        "feasible_calls": round(mean(r.feasible_calls for r in results), 2),
        "total_ms": round(mean(r.total_ms for r in results), 3),
        "p95_check_ms": round(mean(r.p95_check_ms for r in results), 4),
        "solves_per_sec": round(mean(r.solves_per_sec for r in results), 2),
    }


def run_suite_c(profile) -> tuple[list[dict], list[dict]]:
    """Mode C1: M=50,000, TPM [1, 1,000,000], answers near 1% / 50% / 99%."""
    lo, hi = 1, 1_000_000
    specs = [
        ("1% (~10K TPM)", 1),   # 50,000 events / 5 min = 10,000 events/min -> ~10K TPM!
        ("50% (~500K TPM)", 50),  # 10,000 * 50 = ~500K TPM!
        ("99% (~990K TPM)", 99),  # 10,000 * 99 = ~990K TPM!
    ]
    cases = []
    for label, tok_each in specs:
        jobs = _build_balanced_trace(num_events=M_EVENTS, tokens_per_event=tok_each, latency_ms=100, deadline_slack_ms=2_000)
        rpm_lim = ((60_000, 1_000_000),)

        def pred(q: int) -> bool:
            return simulate_fixed_order(
                jobs,
                200,
                profile,
                quota_tpm=q,
                rpm_limits=rpm_lim,
                limiter="sliding_window_strict_fifo",
                include_events=False,
            ).feasible

        b_stats = _avg_search(lambda: binary_search_min(lo, hi, pred, record_trace=False, verify_cert=False))
        e_stats = _avg_search(lambda: exponential_search_min(lo, hi, pred, record_trace=False, verify_cert=False))
        true_opt = b_stats["optimal"]
        lin = linear_scan_min(lo, hi, pred, max_probes=LINEAR_CAP, true_optimal_for_extrapolation=true_opt)
        lin_calls = lin.estimated_full_calls if lin.extrapolated else lin.feasible_calls
        lin_ms = lin.estimated_full_ms if lin.extrapolated else lin.total_ms
        speedup = round(lin_calls / b_stats["feasible_calls"], 1) if b_stats["feasible_calls"] else 0.0
        pct_cut = round((lin_calls - b_stats["feasible_calls"]) / lin_calls * 100.0, 4) if lin_calls else 0.0

        cases.append(
            {
                "label": label,
                "tokens_per_event": tok_each,
                "true_q_min_tpm": true_opt,
                "position_pct": round((true_opt / hi) * 100.0, 2) if true_opt else None,
                "binary": b_stats,
                "exponential": e_stats,
                "linear": {
                    "measured_calls": lin.feasible_calls,
                    "measured_ms": round(lin.total_ms, 3),
                    "p95_check_ms": round(lin.p95_check_ms, 4),
                    "extrapolated": lin.extrapolated,
                    "estimated_full_calls": lin_calls,
                    "estimated_full_ms": round(lin_ms, 2) if lin_ms is not None else None,
                },
                "check_speedup_x": speedup,
                "check_reduction_pct": pct_cut,
            }
        )

    # Scaling curve over search range size R (fixed 50k trace scaled to ~50% of R)
    scaling = []
    for r_hi in [1_000, 10_000, 100_000, 1_000_000]:
        tok_each = max(1, r_hi // 20_000)
        jobs = _build_balanced_trace(num_events=M_EVENTS, tokens_per_event=tok_each, latency_ms=100, deadline_slack_ms=2_000)
        rpm_lim = ((60_000, 1_000_000),)

        def pred_r(q: int) -> bool:
            return simulate_fixed_order(
                jobs, 200, profile, quota_tpm=q, rpm_limits=rpm_lim, limiter="sliding_window_strict_fifo"
            ).feasible

        b_r = _avg_search(lambda: binary_search_min(1, r_hi, pred_r, record_trace=False, verify_cert=False), runs=3)
        lin_r = linear_scan_min(1, r_hi, pred_r, max_probes=min(300, r_hi), true_optimal_for_extrapolation=b_r["optimal"])
        scaling.append(
            {
                "range_hi": r_hi,
                "true_optimal": b_r["optimal"],
                "binary_calls": b_r["feasible_calls"],
                "binary_ms": b_r["total_ms"],
                "linear_calls": lin_r.estimated_full_calls if lin_r.extrapolated else lin_r.feasible_calls,
                "linear_ms": round(lin_r.estimated_full_ms if lin_r.extrapolated else lin_r.total_ms, 2),
                "linear_extrapolated": lin_r.extrapolated,
            }
        )
    return cases, scaling


def run_suite_a() -> dict:
    """Mode A: AES concurrency search [1, 10,000] on M=50,000 events."""
    jobs = _build_balanced_trace(num_events=M_EVENTS, tokens_per_event=50, latency_ms=1200, deadline_slack_ms=5_000)
    lo, hi = 1, 10_000

    def pred(c: int) -> bool:
        return simulate_mode_a(jobs, c, include_schedule=False)[0]

    b_stats = _avg_search(lambda: binary_search_min(lo, hi, pred, record_trace=False, verify_cert=False), runs=5)
    e_stats = _avg_search(lambda: exponential_search_min(lo, hi, pred, record_trace=False, verify_cert=False), runs=5)
    lin = linear_scan_min(lo, hi, pred, max_probes=300, true_optimal_for_extrapolation=b_stats["optimal"])
    return {
        "search_variable": "AES concurrency (workers)",
        "range": [lo, hi],
        "event_count": M_EVENTS,
        "binary": b_stats,
        "exponential": e_stats,
        "linear": {
            "measured_calls": lin.feasible_calls,
            "extrapolated": lin.extrapolated,
            "estimated_full_calls": lin.estimated_full_calls if lin.extrapolated else lin.feasible_calls,
            "estimated_full_ms": round(lin.estimated_full_ms if lin.extrapolated else lin.total_ms, 2),
        },
    }


def run_suite_b(profile) -> dict:
    """Mode B: Conservative Safe Concurrency Ceiling [1, 5,000] (prefix sums O(W_count) per probe)."""
    jobs = _build_balanced_trace(num_events=M_EVENTS, tokens_per_event=50, latency_ms=200, num_agents=5_000)
    t_pre = time.perf_counter()
    env = build_mode_b_envelope(jobs, profile)
    precompute_ms = round((time.perf_counter() - t_pre) * 1000.0, 3)

    quota_tpm = 250_000
    fixed_rpm = 1_000_000
    lo, hi = 1, len(env.agent_ids)

    def pred(c: int) -> bool:
        return env.token_envelope(c) <= quota_tpm and env.rpm_envelope(c, 60_000) <= fixed_rpm

    b_stats = _avg_search(lambda: binary_search_max(lo, hi, pred, record_trace=False, verify_cert=False), runs=5)
    lin = linear_scan_max(lo, hi, pred, max_probes=5000, true_optimal_for_extrapolation=b_stats["optimal"])
    return {
        "search_variable": "AES concurrency ceiling (unshifted envelope)",
        "range": [lo, hi],
        "event_count": M_EVENTS,
        "agent_count": len(env.agent_ids),
        "precompute_ms": precompute_ms,
        "binary": b_stats,
        "linear": {
            "measured_calls": lin.feasible_calls,
            "measured_ms": round(lin.total_ms, 3),
            "extrapolated": lin.extrapolated,
        },
    }


def _generate_charts(cases_c: list[dict], scaling_c: list[dict]) -> None:
    CHART_DIR.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"font.size": 10, "axes.grid": True, "grid.alpha": 0.25})

    # 1. calls_vs_range.png
    xs = [s["range_hi"] for s in scaling_c]
    b_calls = [s["binary_calls"] for s in scaling_c]
    l_calls = [s["linear_calls"] for s in scaling_c]
    fig, ax = plt.subplots(figsize=(7.5, 4.4))
    ax.plot(xs, l_calls, marker="o", linewidth=2.2, color="#dc2626", label="Linear Scan (est. when capped)*")
    ax.plot(xs, b_calls, marker="s", linewidth=2.2, color="#2563eb", label="Binary Search (exact)")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel("Search Range HI (TPM, log scale)")
    ax.set_ylabel("feasible() Calls (log scale)")
    ax.set_title("Mode C1 Feasibility Calls vs. Search Range (M = 50,000 events)")
    ax.legend()
    fig.tight_layout()
    fig.savefig(CHART_DIR / "calls_vs_range.png", dpi=150)
    plt.close(fig)

    # 2. time_vs_range.png
    b_ms = [s["binary_ms"] for s in scaling_c]
    l_ms = [s["linear_ms"] for s in scaling_c]
    fig, ax = plt.subplots(figsize=(7.5, 4.4))
    ax.plot(xs, l_ms, marker="o", linewidth=2.2, color="#ea580c", label="Linear Solve Time ms (est. when capped)*")
    ax.plot(xs, b_ms, marker="s", linewidth=2.2, color="#059669", label="Binary Solve Time ms (avg 3 runs)")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel("Search Range HI (TPM, log scale)")
    ax.set_ylabel("Total Solve Time (ms, log scale)")
    ax.set_title("Mode C1 Solve Time vs. Search Range (M = 50,000 events)")
    ax.legend()
    fig.tight_layout()
    fig.savefig(CHART_DIR / "time_vs_range.png", dpi=150)
    plt.close(fig)

    # 3. position_invariance.png
    labels = [c["label"] for c in cases_c]
    x = np.arange(len(labels))
    w = 0.26
    fig, ax = plt.subplots(figsize=(7.8, 4.5))
    ax.bar(x - w, [c["binary"]["feasible_calls"] for c in cases_c], width=w, color="#2563eb", label="Binary Search")
    ax.bar(x, [c["exponential"]["feasible_calls"] for c in cases_c], width=w, color="#7c3aed", label="Exponential Search")
    ax.bar(x + w, [c["linear"]["estimated_full_calls"] for c in cases_c], width=w, color="#dc2626", label="Linear Scan (est.)*")
    ax.set_yscale("log")
    ax.set_xticks(x)
    ax.set_xticklabels(labels)
    ax.set_ylabel("feasible() Calls (log scale)")
    ax.set_title("Calls by Optimum Position in [1, 1,000,000] (M = 50,000)")
    for i, c in enumerate(cases_c):
        ax.text(i - w, c["binary"]["feasible_calls"] * 1.15, str(int(c["binary"]["feasible_calls"])), ha="center", fontsize=8)
        ax.text(i, c["exponential"]["feasible_calls"] * 1.15, str(int(c["exponential"]["feasible_calls"])), ha="center", fontsize=8)
        ax.text(i + w, c["linear"]["estimated_full_calls"] * 1.15, f"{int(c['linear']['estimated_full_calls']):,}", ha="center", fontsize=7.5)
    ax.legend()
    fig.tight_layout()
    fig.savefig(CHART_DIR / "position_invariance.png", dpi=150)
    plt.close(fig)


def _write_report(payload: dict) -> None:
    lines = [
        "# AgentThrottleFit — Benchmark Report",
        "",
        f"Generated: `{payload['generated_at']}` · Python `{payload['python_version']}` · `M = {payload['event_count']:,}` events · `1` warmup + `{payload['runs_per_case']}` timed runs averaged.",
        "",
        "## Suite C1 — Strict-FIFO Sliding Window Quota (`[1, 1,000,000]` TPM)",
        "",
        "| Case | True Q* (TPM) | Binary Calls | Binary ms | p95 Check ms | Solves/s | Exp Calls | Linear Calls* | Linear ms* | Speedup | Cut % |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for c in payload["suite_c"]["cases"]:
        b = c["binary"]
        e = c["exponential"]
        ln = c["linear"]
        lines.append(
            f"| {c['label']} | {c['true_q_min_tpm']:,} | {b['feasible_calls']} | {b['total_ms']} | "
            f"{b['p95_check_ms']} | {b['solves_per_sec']} | {e['feasible_calls']} | "
            f"{ln['estimated_full_calls']:,}* | {ln['estimated_full_ms']:,.1f}* | "
            f"{c['check_speedup_x']:,.1f}× | {c['check_reduction_pct']}% |"
        )
    lines += [
        "",
        "*\\*Linear scan is capped at `500` probes; full calls and times are conservative extrapolations (`avg_probe_ms × (Q* − LO + 1)`).*",
        "",
        "## Suite A — AES Concurrency (`[1, 10,000]` workers, `heapq` FIFO)",
        "",
        f"- True `C_min`: **`{payload['suite_a']['binary']['optimal']}`** AES",
        f"- Binary: **`{payload['suite_a']['binary']['feasible_calls']}` calls**, `{payload['suite_a']['binary']['total_ms']} ms`, `p95 = {payload['suite_a']['binary']['p95_check_ms']} ms`",
        f"- Exponential: **`{payload['suite_a']['exponential']['feasible_calls']}` calls**, `{payload['suite_a']['exponential']['total_ms']} ms`",
        f"- Linear (est.): **`{payload['suite_a']['linear']['estimated_full_calls']}` calls**, `{payload['suite_a']['linear']['estimated_full_ms']} ms`",
        "",
        "## Suite B — Conservative Safe Concurrency Ceiling (Prefix Sums)",
        "",
        f"- Precompute (`50,000` events → `5,000` agents): **`{payload['suite_b']['precompute_ms']} ms`**",
        f"- True `C_max`: **`{payload['suite_b']['binary']['optimal']}`** AES",
        f"- Binary probe loop (`O(W_count)` per probe): **`{payload['suite_b']['binary']['feasible_calls']}` calls**, **`{payload['suite_b']['binary']['total_ms']} ms`**",
        f"- Linear probe loop: **`{payload['suite_b']['linear']['measured_calls']}` calls**, `{payload['suite_b']['linear']['measured_ms']} ms`",
        "",
        "## Charts",
        "- `benchmarks/charts/calls_vs_range.png`",
        "- `benchmarks/charts/time_vs_range.png`",
        "- `benchmarks/charts/position_invariance.png`",
        "",
        "> **Position-invariance note:** Moving `Q*` from 1% to 99% changes **probe count/runtime slightly** (especially for exponential search, which thrives near `LO`), never the feasibility function's correctness.",
    ]
    REPORT_MD.parent.mkdir(parents=True, exist_ok=True)
    REPORT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    profile = get_admission_profile("openai_preflight")
    print("Running Suite C1 (50k x 1M, 1%/50%/99% + scaling)...")
    cases_c, scaling_c = run_suite_c(profile)
    print("Running Suite A (50k AES concurrency)...")
    suite_a = run_suite_a()
    print("Running Suite B (50k -> 5k agents prefix-sum ceiling)...")
    suite_b = run_suite_b(profile)

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "python_version": sys.version.split()[0],
        "event_count": M_EVENTS,
        "runs_per_case": RUNS,
        "linear_cap": LINEAR_CAP,
        "suite_a": suite_a,
        "suite_b": suite_b,
        "suite_c": {
            "range": [1, 1_000_000],
            "cases": cases_c,
            "scaling_curve": scaling_c,
        },
    }
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    _generate_charts(cases_c, scaling_c)
    _write_report(payload)
    print(f"Done! Saved {OUT_JSON}, charts in {CHART_DIR}, and {REPORT_MD}.")


if __name__ == "__main__":
    main()
