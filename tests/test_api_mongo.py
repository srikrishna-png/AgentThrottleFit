"""FastAPI & isolated MongoDB integration tests (skips DB-mutating tests if mongod unavailable)."""

import json
import os
import pytest
from fastapi.testclient import TestClient

from backend.db.connection import get_database, ping_database
from backend.db.schema import ensure_schema
from backend.main import create_app


@pytest.fixture
def client():
    return TestClient(create_app())


def test_health_and_providers(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert "solver_version" in r.json()

    rp = client.get("/api/providers")
    assert rp.status_code == 200
    ids = {p["profile_id"] for p in rp.json()["profiles"]}
    assert {"openai_preflight", "azure_payg_predeploy_plan", "azure_payg_foundry_consumption", "azure_ptu_weighted", "actual_usage_baseline"} <= ids


def test_inline_plan_and_unknown_profile_rejected(client):
    bad = client.post("/api/plan", json={"inline_jobs": [], "provider_profile": "made_up_profile"})
    assert bad.status_code == 422

    ok = client.post(
        "/api/plan",
        json={
            "provider_profile": "openai_preflight",
            "quota_tpm": 5000,
            "fixed_rpm": 100,
            "persist_run": False,
            "inline_jobs": [
                {
                    "job_id": "j1",
                    "agent_id": "a1",
                    "arrival_ms": 0,
                    "deadline_ms": 10000,
                    "requests": [
                        {
                            "request_id": "r1",
                            "pre_compute_ms": 0,
                            "model_latency_ms": 1000,
                            "input_tokens": 200,
                            "estimated_input_tokens": 250,
                            "output_tokens": 50,
                            "max_output_tokens": 1000,
                        }
                    ],
                }
            ],
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["status"] == "JOINTLY_VALID"
    assert body["c_min_aes"] == 1
    assert "Server-Timing" in ok.headers


def test_edge_cases_and_ptu_endpoints(client):
    er = client.post("/api/edge-cases/run", json={})
    assert er.status_code == 200
    assert er.json()["passed"] == 9

    pr = client.post(
        "/api/ptu-estimate",
        json={
            "model": "gpt-4o",
            "window_minutes": 1.0,
            "inline_jobs": [
                {
                    "job_id": "j1",
                    "agent_id": "a1",
                    "arrival_ms": 0,
                    "deadline_ms": 60000,
                    "requests": [
                        {
                            "request_id": "r1",
                            "pre_compute_ms": 0,
                            "model_latency_ms": 1000,
                            "input_tokens": 1000,
                            "estimated_input_tokens": 1000,
                            "output_tokens": 250,
                            "max_output_tokens": 500,
                            "cached_tokens": 200,
                        }
                    ],
                }
            ],
        },
    )
    assert pr.status_code == 200
    assert pr.json()["estimator"] == "model_specific_ptu_estimator"


def test_live_mini_benchmark_and_fuzz(client):
    br = client.post("/api/benchmarks/run", json={"num_events": 100, "range_hi": 200_000, "aes_count": 20})
    assert br.status_code == 200
    assert br.json()["result"]["status"] == "OPTIMAL_PROVEN_MONOTONIC"

    fr = client.post("/api/edge-cases/fuzz", json={"num_cases": 40, "seed": 7})
    assert fr.status_code == 200
    assert fr.json()["failed"] == 0


def test_isolated_mongo_crud_and_json_schema_if_available():
    status = ping_database()
    if not status["connected"]:
        pytest.skip("MongoDB not reachable in this environment.")

    from backend.db.repositories import delete_trace, get_analytics, list_traces, save_plan_run, save_trace
    from backend.algo.planner import plan_safe_range
    from backend.algo.workload import Job, JobRequest
    from pymongo.errors import WriteError

    db = get_database(db_name="agentthrottlefit_test_suite")
    try:
        ensure_schema(db, is_vercel=False, force=True)
        jobs = [Job("tj1", "ta1", 0, 10_000, (JobRequest("tr1", 0, 1000, 100, 100, 50, 200),))]
        meta = save_trace(db, trace_id="t-suite-1", name="Suite Trace", source="test", workload_kind="chat_steady", jobs=jobs)
        assert meta["job_count"] == 1
        assert any(t["trace_id"] == "t-suite-1" for t in list_traces(db))

        # Verify $jsonSchema rejects negative token count at DB layer
        with pytest.raises(WriteError):
            db["trace_jobs"].insert_one(
                {
                    "trace_id": "t-bad",
                    "seq": 0,
                    "job_id": "b1",
                    "agent_id": "a1",
                    "arrival_ms": 0,
                    "deadline_ms": 1000,
                    "requests": [
                        {
                            "request_id": "br1",
                            "pre_compute_ms": 0,
                            "model_latency_ms": 100,
                            "input_tokens": -5,
                            "estimated_input_tokens": 0,
                            "output_tokens": 0,
                            "max_output_tokens": 0,
                        }
                    ],
                }
            )

        plan = plan_safe_range(jobs, profile_id="openai_preflight", quota_tpm=5000, fixed_rpm=100, include_schedules=False)
        saved = save_plan_run(db, trace_id="t-suite-1", trace_name="Suite Trace", plan_result=plan, db_ms=1.0)
        assert saved["status"] == "JOINTLY_VALID"
        assert get_analytics(db)["total_runs"] >= 1
        assert delete_trace(db, "t-suite-1") is True
    finally:
        db.client.drop_database("agentthrottlefit_test_suite")
