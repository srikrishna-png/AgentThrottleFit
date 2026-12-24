"""Idempotent seeder for demo agent traces and starter optimization runs."""

from __future__ import annotations

from pymongo.database import Database

from ..algo.edge_cases import fifo_bunching_4job_jobs, multi_request_counterexample_jobs
from ..algo.generator import generate_trace
from ..algo.planner import plan_safe_range
from ..algo.workload import Job, JobRequest
from .repositories import save_plan_run, save_trace


def seed_demo_data(db: Database, *, force: bool = False) -> dict[str, int]:
    """Seed 5 representative agent traces + starter runs (idempotent unless force=True)."""
    if not force and db["traces"].count_documents({}) > 0:
        return {"seeded_traces": 0, "seeded_runs": 0}

    specs = [
        (
            "trace-chat-steady-60",
            "Support Chat Steady (60 Jobs)",
            "Fixed-order single-request chat traffic eligible for proven Mode C binary search.",
            "chat_steady",
            generate_trace(num_jobs=60, num_agents=10, kind="chat_steady", seed=10),
        ),
        (
            "trace-eval-max-tokens-trap",
            "Nightly Eval — max_output_tokens=4096 Trap (40 Jobs)",
            "Actual tokens ~300 but max_output_tokens=4096 — exposes OpenAI pre-flight inflation vs billing.",
            "eval_burst_max_tokens_trap",
            generate_trace(num_jobs=40, num_agents=8, kind="eval_burst_max_tokens_trap", seed=20),
        ),
        (
            "trace-coding-loops-30",
            "Autonomous Coding Agent Loops (30 Multi-Step Jobs)",
            "Multi-request jobs with pre_compute tool steps; triggers Mode C upward grid scan safely.",
            "coding_agent_loops",
            generate_trace(num_jobs=30, num_agents=6, kind="coding_agent_loops", seed=30),
        ),
        (
            "trace-runaway-90m-sla",
            "Runaway 90-min Task vs 60-min SLA",
            "Spec Option 2 classic INFEASIBLE trap where ceil(total/T)=3 underestimates.",
            "counterexample",
            [
                Job("j1", "a1", 0, 60_000, (JobRequest("r1", 0, 90_000, 100, 100, 50, 50),)),
                Job("j2", "a2", 0, 60_000, (JobRequest("r2", 0, 20_000, 100, 100, 50, 50),)),
                Job("j3", "a3", 0, 60_000, (JobRequest("r3", 0, 20_000, 100, 100, 50, 50),)),
            ],
        ),
        (
            "trace-counterex-multi-req",
            "Counterexample: Multi-Request Q=80 Pass vs Q=90 Fail",
            "2-job trace proving dynamic interleaving across >=2 workers can break Mode C monotonicity.",
            "counterexample",
            multi_request_counterexample_jobs(),
        ),
        (
            "trace-counterex-fifo-4job",
            "Counterexample: 4-Job FIFO Bunching (c=1 F, c=2 F, c=3 T)",
            "Proves raw FIFO sliding-window quota feasibility is non-monotonic in worker count c.",
            "counterexample",
            fifo_bunching_4job_jobs(),
        ),
    ]

    seeded_traces = 0
    seeded_runs = 0
    for tid, name, desc, kind, jobs in specs:
        if force or db["traces"].find_one({"trace_id": tid}) is None:
            save_trace(db, trace_id=tid, name=name, source="seed", workload_kind=kind, jobs=jobs, description=desc)
            seeded_traces += 1

    if force or db["plan_runs"].count_documents({}) == 0:
        starter_plans = [
            ("trace-chat-steady-60", "Support Chat Steady (60 Jobs)", "openai_preflight", 40_000, 120),
            ("trace-eval-max-tokens-trap", "Nightly Eval — max_output_tokens=4096 Trap (40 Jobs)", "openai_preflight", 30_000, 120),
            ("trace-coding-loops-30", "Autonomous Coding Agent Loops (30 Multi-Step Jobs)", "azure_payg_predeploy_plan", 60_000, None),
        ]
        for tid, name, prof_id, q_tpm, rpm in starter_plans:
            jobs = [Job.from_dict(d) for d in db["trace_jobs"].find({"trace_id": tid}, {"_id": 0, "trace_id": 0, "seq": 0}).sort("seq", 1)]
            plan = plan_safe_range(jobs, profile_id=prof_id, quota_tpm=q_tpm, fixed_rpm=rpm, include_schedules=False)
            save_plan_run(db, trace_id=tid, trace_name=name, plan_result=plan, db_ms=0.0)
            seeded_runs += 1

    return {"seeded_traces": seeded_traces, "seeded_runs": seeded_runs}
