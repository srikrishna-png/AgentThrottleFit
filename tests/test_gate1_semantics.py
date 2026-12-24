"""Tests for Gate 1: strict validation, unified Job/AES model, and versioned provider semantics."""

import json
from pathlib import Path

import pytest

from backend.algo.providers import get_admission_profile, get_profile
from backend.algo.ptu import estimate_ptu_for_jobs
from backend.algo.schema import ValidationError
from backend.algo.semantics import azure_payg, azure_ptu, openai
from backend.algo.workload import AESConfig, Job, JobRequest, is_fixed_order_eligible, job_from_flat_event, sort_jobs

GOLDEN_PATH = Path(__file__).parent / "golden" / "vectors.json"


def test_rejects_bool_float_and_negative_inputs():
    with pytest.raises(ValidationError):
        JobRequest("r1", True, 1000, 100, 100, 10, 20)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        JobRequest("r2", 0, 100.5, 100, 100, 10, 20)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        JobRequest("r3", 0, -1, 100, 100, 10, 20)
    with pytest.raises(ValidationError):
        JobRequest("r4", 0, 100, 50, 50, 10, 20, cached_tokens=51)
    with pytest.raises(ValidationError):
        JobRequest("r5", 0, 100, 50, 50, 10, 20, best_of=0)


def test_rejects_empty_requests_and_bad_deadline():
    with pytest.raises(ValidationError):
        Job("j1", "a1", 100, 50, (JobRequest("r1", 0, 10, 10, 10, 1, 10),))
    with pytest.raises(ValidationError):
        Job("j2", "a1", 0, 100, ())


def test_unknown_provider_and_unknown_ptu_model_fail_loudly():
    with pytest.raises(ValidationError):
        get_profile("nonexistent_provider")
    with pytest.raises(ValidationError):
        get_admission_profile("azure_ptu_weighted")
    with pytest.raises(ValidationError):
        azure_ptu.get_model_ptu_config("unknown-model-99")


def test_provider_accounting_golden_vectors():
    golden = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
    for case in golden["provider_accounting"]:
        prof = get_admission_profile(case["profile_id"])
        req = JobRequest.from_dict(case["request"])
        assert prof.account_tokens is not None
        assert prof.account_tokens(req) == case["expected_tokens"], case["name"]


def test_azure_proportional_rpm_and_60s_only_tpm():
    prof = get_admission_profile("azure_payg_predeploy_plan")
    assert prof.token_window_ms == 60_000
    assert prof.rpm_coupled_to_tpm is True
    lim_10k = dict(prof.derive_rpm_limits(10_000, model="gpt-4o", short_rpm_window_ms=10_000))
    lim_50k = dict(prof.derive_rpm_limits(50_000, model="gpt-4o", short_rpm_window_ms=10_000))
    assert lim_10k[60_000] == 60
    assert lim_10k[10_000] == 10
    assert lim_50k[60_000] == 300
    assert lim_50k[10_000] == 50
    # Non-decreasing across TPM
    prev = 0
    for tpm in [1, 100, 1000, 5000, 20000, 100000]:
        r = azure_payg.derive_rpm_from_tpm(tpm, 6)
        assert r >= prev
        prev = r


def test_openai_independent_rpm_requires_fixed_rpm():
    prof = get_admission_profile("openai_preflight")
    with pytest.raises(ValidationError):
        prof.derive_rpm_limits(100_000, fixed_rpm=None)
    assert openai.short_rpm_windows(42) == ((60_000, 42),)


def test_aes_mapping_and_deterministic_sort():
    cfg = AESConfig(aes_per_sandbox=3)
    assert cfg.aes_to_sandboxes(0) == 0
    assert cfg.aes_to_sandboxes(1) == 1
    assert cfg.aes_to_sandboxes(3) == 1
    assert cfg.aes_to_sandboxes(4) == 2

    j_b = Job("job_b", "a", 100, 500, (JobRequest("rb", 0, 10, 10, 10, 1, 10),))
    j_a = Job("job_a", "a", 100, 500, (JobRequest("ra", 0, 10, 10, 10, 1, 10),))
    assert [j.job_id for j in sort_jobs([j_b, j_a])] == ["job_a", "job_b"]


def test_flat_adapter_is_fixed_order_eligible():
    job = job_from_flat_event(
        {
            "request_id": "flat_1",
            "arrival_ms": 0,
            "duration_ms": 1200,
            "input_tokens": 200,
            "output_tokens": 80,
            "max_output_tokens": 400,
            "deadline_ms": 5000,
        }
    )
    assert is_fixed_order_eligible([job]) is True
    multi = Job("m1", "a", 0, 5000, (job.requests[0], JobRequest("flat_2", 0, 500, 10, 10, 5, 10)))
    assert is_fixed_order_eligible([multi]) is False


def test_ptu_estimator_uses_model_specific_config():
    req = JobRequest("p1", 0, 1000, 1000, 1000, 250, 500, cached_tokens=500, model="gpt-4o")
    job = Job("j1", "a1", 0, 60_000, (req,))
    res_4o = estimate_ptu_for_jobs([job], model="gpt-4o", window_minutes=1.0)
    res_o3 = estimate_ptu_for_jobs([job], model="o3-mini", window_minutes=1.0)
    # gpt-4o excludes cached input (weight 0), o3-mini charges cached input (weight 1)
    assert res_4o["normalized_tokens_total"] == 500 * 1 + 250 * 4
    assert res_o3["normalized_tokens_total"] == 500 * 1 + 500 * 1 + 250 * 4
    assert res_4o["estimator"] == "model_specific_ptu_estimator"
