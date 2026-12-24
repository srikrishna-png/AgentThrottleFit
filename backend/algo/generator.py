"""Deterministic synthetic agent-workload trace generator (including 50k benchmark traces)."""

from __future__ import annotations

import random
from typing import Literal

from .workload import Job, JobRequest

TraceKind = Literal["chat_steady", "coding_agent_loops", "eval_burst_max_tokens_trap", "fixed_order_burst"]


def generate_trace(
    *,
    num_jobs: int = 100,
    num_agents: int = 10,
    kind: TraceKind = "fixed_order_burst",
    seed: int = 42,
    model: str = "gpt-4o",
    deadline_slack_ms: int = 120_000,
    arrival_span_ms: int = 60_000,
) -> list[Job]:
    """Generate a reproducible list of Job objects for demos, testing, or benchmarks."""
    rng = random.Random(seed)
    jobs: list[Job] = []

    for i in range(num_jobs):
        aid = f"agent_{(i % max(1, num_agents)):03d}"
        jid = f"job_{i:06d}"

        if kind == "chat_steady":
            arr = (i * arrival_span_ms) // max(1, num_jobs)
            in_tok = rng.randint(400, 1200)
            out_tok = rng.randint(150, 450)
            reqs = (
                JobRequest(
                    request_id=f"req_{i:06d}_0",
                    pre_compute_ms=0,
                    model_latency_ms=rng.randint(800, 2200),
                    input_tokens=in_tok,
                    estimated_input_tokens=in_tok + rng.randint(0, 60),
                    output_tokens=out_tok,
                    max_output_tokens=out_tok + rng.randint(100, 300),
                    cached_tokens=rng.randint(0, in_tok // 3),
                    tool_calls=0,
                    best_of=1,
                    model=model,
                ),
            )
            dl = arr + reqs[0].model_latency_ms + deadline_slack_ms
        elif kind == "coding_agent_loops":
            arr = rng.randint(0, arrival_span_ms)
            steps = rng.randint(2, 4)
            step_reqs: list[JobRequest] = []
            total_dur = 0
            for s in range(steps):
                in_tok = rng.randint(1500, 6000) + s * 800
                out_tok = rng.randint(250, 900)
                pre = rng.randint(500, 2500)
                lat = rng.randint(1800, 5500)
                total_dur += pre + lat
                step_reqs.append(
                    JobRequest(
                        request_id=f"req_{i:06d}_{s}",
                        pre_compute_ms=pre,
                        model_latency_ms=lat,
                        input_tokens=in_tok,
                        estimated_input_tokens=in_tok + rng.randint(20, 150),
                        output_tokens=out_tok,
                        max_output_tokens=rng.choice([2048, 4096]),
                        cached_tokens=rng.randint(0, in_tok // 2),
                        tool_calls=rng.randint(1, 3),
                        best_of=1,
                        model=model,
                    )
                )
            reqs = tuple(step_reqs)
            dl = arr + total_dur + deadline_slack_ms
        elif kind == "eval_burst_max_tokens_trap":
            arr = rng.randint(0, max(1, arrival_span_ms // 4))
            in_tok = rng.randint(300, 900)
            out_tok = rng.randint(60, 180)
            reqs = (
                JobRequest(
                    request_id=f"req_{i:06d}_0",
                    pre_compute_ms=0,
                    model_latency_ms=rng.randint(700, 1800),
                    input_tokens=in_tok,
                    estimated_input_tokens=in_tok + 25,
                    output_tokens=out_tok,
                    max_output_tokens=4096,  # Intentional max_output_tokens bloat!
                    cached_tokens=0,
                    tool_calls=0,
                    best_of=1,
                    model=model,
                ),
            )
            dl = arr + reqs[0].model_latency_ms + deadline_slack_ms
        else:
            # fixed_order_burst (Mode C eligible: 1 req, pre_compute=0)
            arr = rng.randint(0, arrival_span_ms)
            in_tok = rng.randint(200, 1800)
            out_tok = rng.randint(100, 600)
            reqs = (
                JobRequest(
                    request_id=f"req_{i:06d}_0",
                    pre_compute_ms=0,
                    model_latency_ms=rng.randint(500, 2000),
                    input_tokens=in_tok,
                    estimated_input_tokens=in_tok + rng.randint(0, 80),
                    output_tokens=out_tok,
                    max_output_tokens=out_tok + rng.randint(100, 800),
                    cached_tokens=rng.randint(0, in_tok // 4),
                    tool_calls=0,
                    best_of=1,
                    model=model,
                ),
            )
            dl = arr + reqs[0].model_latency_ms + deadline_slack_ms

        jobs.append(
            Job(
                job_id=jid,
                agent_id=aid,
                arrival_ms=arr,
                deadline_ms=dl,
                requests=reqs,
                post_compute_ms=0,
            )
        )

    jobs.sort(key=lambda j: (j.arrival_ms, j.job_id))
    return jobs


def generate_benchmark_trace(
    *,
    num_events: int = 50_000,
    seed: int = 2026,
    model: str = "gpt-4o",
) -> list[Job]:
    """Generate a fast, deterministic 50,000-event fixed-order trace for benchmarking Modes A/B/C."""
    rng = random.Random(seed)
    jobs: list[Job] = []
    # Spread across 300s (5 minutes) with realistic bursts so TPM answers span [1, 1,000,000]
    span_ms = 300_000
    for i in range(num_events):
        arr = (i * span_ms) // num_events + rng.randint(0, 5)
        tok = rng.randint(120, 600)
        lat = rng.randint(100, 600)
        jobs.append(
            Job(
                job_id=f"b_{i:05d}",
                agent_id=f"ag_{i % 500:03d}",
                arrival_ms=arr,
                deadline_ms=span_ms + 600_000,
                requests=(
                    JobRequest(
                        request_id=f"br_{i:05d}",
                        pre_compute_ms=0,
                        model_latency_ms=lat,
                        input_tokens=tok,
                        estimated_input_tokens=tok,
                        output_tokens=100,
                        max_output_tokens=200,
                        cached_tokens=0,
                        tool_calls=0,
                        best_of=1,
                        model=model,
                    ),
                ),
            )
        )
    jobs.sort(key=lambda j: (j.arrival_ms, j.job_id))
    return jobs
