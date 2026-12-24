"""Tests for solver invariants, Mode A, Mode B, Mode C1/C2 exhaustive + seeded fuzz, and Planner."""

import json
import random
from itertools import product
from pathlib import Path

import pytest

from backend.algo.anomalies import analyze_trace_anomalies
from backend.algo.edge_cases import (
    fifo_bunching_4job_jobs,
    multi_request_counterexample_jobs,
    run_all_presets,
    run_fuzz_suite,
)
from backend.algo.generator import generate_trace
from backend.algo.mode_a import simulate_mode_a, solve_mode_a
from backend.algo.mode_b import build_mode_b_envelope, compute_q_min_envelope, detect_fifo_bunching_anomaly, solve_mode_b
from backend.algo.mode_c import solve_mode_c
from backend.algo.planner import plan_safe_range
from backend.algo.providers import get_admission_profile
from backend.algo.semantics.generic_limiters import (
    _ExactIntTokenBucket,
    _SlidingWindowQueue,
    simulate_dynamic_multi_request,
    simulate_fixed_order,
    simulate_sw_ooo_non_monotonic,
)
from backend.algo.solver import (
    binary_search_max,
    binary_search_min,
    exponential_search_min,
    linear_scan_max,
    linear_scan_min,
)
from backend.algo.workload import Job, JobRequest, sort_jobs

GOLDEN_PATH = Path(__file__).parent / "golden" / "vectors.json"


# ---- Solver Tests ----
def test_solver_min_max_exp_linear_agree():
    for target in [1, 2, 17, 50, 99, 100]:
        b = binary_search_min(1, 100, lambda x, t=target: x >= t)
        e = exponential_search_min(1, 100, lambda x, t=target: x >= t)
        l = linear_scan_min(1, 100, lambda x, t=target: x >= t, max_probes=200)
        assert b.optimal == e.optimal == l.optimal == target
        assert b.certificate is not None and b.certificate.verified is True

        bm = binary_search_max(1, 100, lambda x, t=target: x <= t)
        lm = linear_scan_max(1, 100, lambda x, t=target: x <= t, max_probes=200)
        assert bm.optimal == lm.optimal == target
        assert bm.certificate is not None and bm.certificate.verified is True


# ---- Gate 2: Mode A ----
def test_mode_a_golden_and_monotonicity():
    golden = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
    for case in golden["mode_a"]:
        jobs = [Job.from_dict(j) for j in case["jobs"]]
        res = solve_mode_a(jobs)
        assert res["status"] == case["expected_status"], case["name"]
        assert res["c_min_aes"] == case["expected_c_min_aes"], case["name"]
        if res["c_min_aes"] is not None:
            assert res["search"]["certificate"]["verified"] is True

    # Property check across 500 random traces: increasing c never increases any finish time
    rng = random.Random(101)
    for _ in range(500):
        n = rng.randint(1, 12)
        jobs = sort_jobs(
            [
                Job(
                    f"j{i}",
                    f"a{i}",
                    rng.randint(0, 10_000),
                    100_000,
                    (JobRequest(f"r{i}", rng.randint(0, 2000), rng.randint(500, 10_000), 100, 100, 50, 100),),
                )
                for i in range(n)
            ]
        )
        prev_fin = None
        for c in range(1, n + 1):
            _, _, sched = simulate_mode_a(jobs, c, include_schedule=True)
            fin_map = {e.job_id: e.finish_ms for e in sched}
            if prev_fin is not None:
                for jid, f_now in fin_map.items():
                    assert f_now <= prev_fin[jid]
            prev_fin = fin_map


# ---- Gate 3: Mode B ----
def test_mode_b_prefix_sums_and_fifo_counterexample():
    prof = get_admission_profile("azure_payg_predeploy_plan")
    jobs = generate_trace(num_jobs=40, num_agents=8, kind="coding_agent_loops", seed=11)
    res = solve_mode_b(jobs, prof, quota_tpm=20_000, model="gpt-4o")
    assert res["status"] in {"OPTIMAL", "INFEASIBLE"}
    assert "Unshifted Timing Assumption" in res["label"]
    if res["status"] == "OPTIMAL":
        assert res["search"]["certificate"]["verified"] is True
    # Ensure TPM envelope is computed ONLY on 60s window
    env = build_mode_b_envelope(jobs, prof, short_rpm_window_ms=10_000)
    assert env.token_window_ms == 60_000
    assert 10_000 in env.rpm_windows_ms
    q_inv = compute_q_min_envelope(env, 4, prof, model="gpt-4o", short_rpm_window_ms=10_000)
    assert q_inv["q_min_envelope_tpm"] >= env.token_envelope(4)
    # Check Q_min_envelope actually makes C_max(Q_min_envelope) >= 4
    recheck = solve_mode_b(jobs, prof, quota_tpm=q_inv["q_min_envelope_tpm"], model="gpt-4o", short_rpm_window_ms=10_000)
    assert recheck["c_max_aes"] >= 4

    # Exact 4-job FIFO bunching anomaly check
    oai = get_admission_profile("openai_preflight")
    diag = detect_fifo_bunching_anomaly(fifo_bunching_4job_jobs(), oai, window_ms=10_000, quota_tokens=100, max_workers=4)
    omap = {o["aes_count"]: o["feasible"] for o in diag["outcomes"]}
    assert omap[1] is False and omap[2] is False and omap[3] is True
    assert diag["has_anomaly"] is True


# ---- Gate 4: Mode C1 (Exhaustive n<=4 + Seeded Fuzz + OOO & Multi-Request Counterexamples) ----
def test_mode_c1_exhaustive_small_state():
    prof = get_admission_profile("openai_preflight")
    checked = 0
    for a1, a2, a3 in product(range(4), repeat=3):
        if not (a1 <= a2 <= a3):
            continue
        arrs = [0, a1, a2, a3]
        for costs in product(range(1, 3), repeat=4):
            jobs = [
                Job(f"j{i}", f"a{i}", arrs[i], 1000, (JobRequest(f"r{i}", 0, 1, costs[i], costs[i], 0, costs[i]),))
                for i in range(4)
            ]
            for q in range(max(costs), sum(costs)):
                # Override 60s window locally using _SlidingWindowQueue directly at W=3
                def run_w3(quota: int) -> list[int]:
                    sw = _SlidingWindowQueue(quota, 3)
                    prev = 0
                    out = []
                    for a, c in zip(arrs, costs):
                        t = sw.earliest_admit_time(max(a, prev), c)
                        sw.consume_at(t, c)
                        prev = t
                        out.append(t)
                    return out

                s1, s2 = run_w3(q), run_w3(q + 1)
                checked += 1
                for i in range(4):
                    assert s2[i] <= s1[i], f"C1 violation: arrs={arrs}, costs={costs}, q={q}, s1={s1}, s2={s2}"
    assert checked == 1300


def test_mode_c1_seeded_fuzz_fixed_order_with_derived_rpm():
    rng = random.Random(2026)
    prof = get_admission_profile("azure_payg_predeploy_plan")
    for _ in range(1000):
        n = rng.randint(2, 10)
        c_workers = rng.randint(1, 4)
        jobs = sort_jobs(
            [
                Job(
                    f"j{i}",
                    f"a{i}",
                    rng.randint(0, 40_000),
                    500_000,
                    (JobRequest(f"r{i}", 0, rng.randint(200, 3000), rng.randint(50, 400), rng.randint(50, 400), 0, rng.randint(50, 400)),),
                )
                for i in range(n)
            ]
        )
        max_tok = max(prof.account_tokens(j.requests[0]) for j in jobs)  # type: ignore[misc]
        q = rng.randint(max_tok, max_tok + 4000)
        r1 = simulate_fixed_order(
            jobs, c_workers, prof, quota_tpm=q, rpm_limits=prof.derive_rpm_limits(q, model="gpt-4o"), limiter="sliding_window_strict_fifo", include_events=True
        )
        r2 = simulate_fixed_order(
            jobs, c_workers, prof, quota_tpm=q + 50, rpm_limits=prof.derive_rpm_limits(q + 50, model="gpt-4o"), limiter="sliding_window_strict_fifo", include_events=True
        )
        for e1, e2 in zip(r1.admission_events, r2.admission_events):
            assert e2.admit_ms <= e1.admit_ms


def test_multi_request_counterexample_golden_and_grid_guard():
    golden = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
    cx = golden["multi_request_counterexample"]
    jobs = [Job.from_dict(j) for j in cx["jobs"]]
    prof = get_admission_profile(cx["provider_profile"])

    s80 = simulate_dynamic_multi_request(jobs, cx["aes_count"], prof, quota_tpm=80, rpm_limits=((60_000, 100),))
    s90 = simulate_dynamic_multi_request(jobs, cx["aes_count"], prof, quota_tpm=90, rpm_limits=((60_000, 100),))
    assert s80.feasible is cx["expected_q80"]["feasible"]
    assert s80.job_finishes == cx["expected_q80"]["job_finishes"]
    assert s90.feasible is cx["expected_q90"]["feasible"]
    assert s90.job_finishes == cx["expected_q90"]["job_finishes"]

    # Mode C MUST refuse binary search on multi-request jobs and use upward grid scan
    # Starting at lo=75 with step=15 checks 75, 90; starting at lo=60 checks 60 (smallest passing grid value!)
    res_60 = solve_mode_c(jobs, 2, prof, lo=60, hi=120, fixed_rpm=100, grid_step=10)
    assert res_60["method"] == "upward_grid_scan"
    assert res_60["status"] == "SMALLEST_PASSING_GRID_VALUE"
    assert res_60["q_min_paced_tpm"] == 60
    res_80 = solve_mode_c(jobs, 2, prof, lo=80, hi=120, fixed_rpm=100, grid_step=10)
    assert res_80["q_min_paced_tpm"] == 80
    # And Q=90 fails right above Q=80, proving the grid label must NOT imply all higher quotas pass!
    assert s80.feasible is True and s90.feasible is False


# ---- Gate 5: Mode C2 (Exact-Integer Token Bucket Admission-Time Monotonicity) ----
def test_mode_c2_exact_int_token_bucket_exhaustive_and_fuzz():
    # Exhaustive check at W=4, alpha=1/2, n=3
    for a1, a2 in product(range(4), repeat=2):
        if a2 < a1:
            continue
        arrs = [0, a1, a2]
        for costs in product(range(1, 3), repeat=3):
            min_q = max(costs) * 2
            for q in range(min_q, min_q + 6):
                def run_tb(quota: int) -> list[int]:
                    tb = _ExactIntTokenBucket(quota, 4, 1, 2)
                    prev = 0
                    out = []
                    for a, c in zip(arrs, costs):
                        t = max(a, prev) + tb.wait_needed_at(max(a, prev), c)
                        tb.consume_at(t, c)
                        prev = t
                        out.append(t)
                    return out

                s1, s2 = run_tb(q), run_tb(q + 1)
                for i in range(3):
                    assert s2[i] <= s1[i]

    # Seeded fuzz across 1,000 fixed-order dual TPM+RPM token-bucket traces (varying alpha)
    rng = random.Random(777)
    prof = get_admission_profile("azure_payg_predeploy_plan")
    for _ in range(1000):
        n = rng.randint(2, 10)
        c_workers = rng.randint(1, 4)
        a_num, a_den = rng.choice([(1, 1), (1, 2), (3, 4), (1, 4)])
        jobs = sort_jobs(
            [
                Job(
                    f"j{i}",
                    f"a{i}",
                    rng.randint(0, 40_000),
                    500_000,
                    (JobRequest(f"r{i}", 0, rng.randint(200, 3000), rng.randint(40, 250), rng.randint(40, 250), 0, rng.randint(40, 250)),),
                )
                for i in range(n)
            ]
        )
        max_tok = max(prof.account_tokens(j.requests[0]) for j in jobs)  # type: ignore[misc]
        min_q = (max_tok * a_den + a_num - 1) // a_num
        q = rng.randint(min_q, min_q + 5000)
        r1 = simulate_fixed_order(
            jobs, c_workers, prof, quota_tpm=q, rpm_limits=prof.derive_rpm_limits(q, model="gpt-4o"), limiter="token_bucket", alpha_num=a_num, alpha_den=a_den, include_events=True
        )
        r2 = simulate_fixed_order(
            jobs, c_workers, prof, quota_tpm=q + 100, rpm_limits=prof.derive_rpm_limits(q + 100, model="gpt-4o"), limiter="token_bucket", alpha_num=a_num, alpha_den=a_den, include_events=True
        )
        for e1, e2 in zip(r1.admission_events, r2.admission_events):
            assert e2.admit_ms <= e1.admit_ms


def test_mode_c2_oversized_uses_alpha_hi_not_hi():
    prof = get_admission_profile("openai_preflight")
    job = Job("j1", "a1", 0, 60_000, (JobRequest("r1", 0, 1000, 600, 600, 0, 600),))
    res = solve_mode_c([job], 1, prof, lo=1, hi=1000, limiter="token_bucket", alpha_num=1, alpha_den=2, fixed_rpm=100)
    assert res["status"] == "INFEASIBLE"
    assert res["max_burst_capacity"] == 500
    assert res["zero_wait_peak_sw_tpm"] is None  # Two-pointer shortcut is SW-only!


# ---- Gate 6: Planner, Edge Cases, Anomalies & Fuzz ----
def test_all_edge_case_presets_pass():
    summary = run_all_presets()
    failed = [r for r in summary["results"] if not r["passed"]]
    assert not failed, f"Failed presets: {failed}"
    assert summary["passed"] == summary["total"] == 9


def test_differential_fuzz_suite():
    fuzz = run_fuzz_suite(num_cases=250, seed=42)
    assert fuzz["failed"] == 0, f"Fuzz failures: {fuzz['failures']}"


def test_anomaly_detector_flags_max_tokens_bloat():
    jobs = generate_trace(num_jobs=30, num_agents=5, kind="eval_burst_max_tokens_trap", seed=5)
    report = analyze_trace_anomalies(jobs)
    codes = {f["code"] for f in report["flags"]}
    assert "MAX_OUTPUT_TOKENS_BLOAT" in codes


def test_planner_joint_valid_subrange_and_gap_split():
    # Test gap split produces BOTH Q_min_envelope and Q_min_paced
    jobs = [Job(f"j{i}", f"a{i}", 0, 10_000, (JobRequest(f"r{i}", 0, 6000, 1000, 1000, 200, 1000),)) for i in range(4)]
    plan = plan_safe_range(jobs, profile_id="openai_preflight", quota_tpm=1500, fixed_rpm=100, q_search_hi=10_000)
    assert plan["status"] == "GAP_REQUIRES_Q"
    assert plan["gap_analysis"]["q_min_envelope"]["q_min_envelope_tpm"] == 4000
    assert plan["gap_analysis"]["q_min_paced_tpm"] is not None
