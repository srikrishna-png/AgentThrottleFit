"""Unified workload model: Agent Execution Slots (AES), Jobs, and ordered JobRequests.

All modes (A, B, C1, C2) and the mandatory Joint Combined Replay consume this single schema.
Default resource mapping: 1 AES = 1 sandbox worker.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Sequence

from .schema import ValidationError, require_int, require_non_empty_str


@dataclass(frozen=True)
class AESConfig:
    """Defines the common concurrency unit (Agent Execution Slot)."""

    aes_per_sandbox: int = 1
    max_inflight_requests: int = 1

    def __post_init__(self) -> None:
        require_int(self.aes_per_sandbox, "aes_per_sandbox", min_value=1)
        require_int(self.max_inflight_requests, "max_inflight_requests", min_value=1)

    def aes_to_sandboxes(self, aes_count: int) -> int:
        require_int(aes_count, "aes_count", min_value=0)
        if aes_count == 0:
            return 0
        return (aes_count + self.aes_per_sandbox - 1) // self.aes_per_sandbox


@dataclass(frozen=True)
class JobRequest:
    """One sequential LLM API call inside an agent job."""

    request_id: str
    pre_compute_ms: int
    model_latency_ms: int
    input_tokens: int
    estimated_input_tokens: int
    output_tokens: int
    max_output_tokens: int
    cached_tokens: int = 0
    tool_calls: int = 0
    best_of: int = 1
    model: str = "gpt-4o"

    def __post_init__(self) -> None:
        require_non_empty_str(self.request_id, "request_id")
        require_int(self.pre_compute_ms, f"{self.request_id}.pre_compute_ms", min_value=0)
        require_int(self.model_latency_ms, f"{self.request_id}.model_latency_ms", min_value=0)
        require_int(self.input_tokens, f"{self.request_id}.input_tokens", min_value=0)
        require_int(
            self.estimated_input_tokens,
            f"{self.request_id}.estimated_input_tokens",
            min_value=0,
        )
        require_int(self.output_tokens, f"{self.request_id}.output_tokens", min_value=0)
        require_int(self.max_output_tokens, f"{self.request_id}.max_output_tokens", min_value=0)
        require_int(self.cached_tokens, f"{self.request_id}.cached_tokens", min_value=0)
        if self.cached_tokens > self.input_tokens:
            raise ValidationError(
                f"{self.request_id}.cached_tokens ({self.cached_tokens}) cannot exceed "
                f"input_tokens ({self.input_tokens})."
            )
        require_int(self.tool_calls, f"{self.request_id}.tool_calls", min_value=0)
        require_int(self.best_of, f"{self.request_id}.best_of", min_value=1)
        require_non_empty_str(self.model, f"{self.request_id}.model")

    @property
    def unthrottled_span_ms(self) -> int:
        return self.pre_compute_ms + self.model_latency_ms

    @classmethod
    def from_dict(cls, raw: Mapping[str, Any]) -> "JobRequest":
        if not isinstance(raw, Mapping):
            raise ValidationError("Each request must be a JSON object.")
        return cls(
            request_id=raw.get("request_id"),
            pre_compute_ms=raw.get("pre_compute_ms", 0),
            model_latency_ms=raw.get("model_latency_ms", raw.get("duration_ms")),
            input_tokens=raw.get("input_tokens"),
            estimated_input_tokens=raw.get("estimated_input_tokens", raw.get("input_tokens")),
            output_tokens=raw.get("output_tokens"),
            max_output_tokens=raw.get("max_output_tokens"),
            cached_tokens=raw.get("cached_tokens", 0),
            tool_calls=raw.get("tool_calls", 0),
            best_of=raw.get("best_of", 1),
            model=raw.get("model", "gpt-4o"),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "request_id": self.request_id,
            "pre_compute_ms": self.pre_compute_ms,
            "model_latency_ms": self.model_latency_ms,
            "input_tokens": self.input_tokens,
            "estimated_input_tokens": self.estimated_input_tokens,
            "output_tokens": self.output_tokens,
            "max_output_tokens": self.max_output_tokens,
            "cached_tokens": self.cached_tokens,
            "tool_calls": self.tool_calls,
            "best_of": self.best_of,
            "model": self.model,
        }


@dataclass(frozen=True)
class Job:
    """One agent job holding 1 AES worker continuously from job_start to job_finish."""

    job_id: str
    agent_id: str
    arrival_ms: int
    deadline_ms: int
    requests: tuple[JobRequest, ...]
    post_compute_ms: int = 0
    provider_profile: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        require_non_empty_str(self.job_id, "job_id")
        require_non_empty_str(self.agent_id, "agent_id")
        require_int(self.arrival_ms, f"{self.job_id}.arrival_ms", min_value=0)
        require_int(self.deadline_ms, f"{self.job_id}.deadline_ms", min_value=0)
        require_int(self.post_compute_ms, f"{self.job_id}.post_compute_ms", min_value=0)
        if self.deadline_ms < self.arrival_ms:
            raise ValidationError(
                f"{self.job_id}.deadline_ms ({self.deadline_ms}) cannot be earlier than "
                f"arrival_ms ({self.arrival_ms})."
            )
        if not self.requests:
            raise ValidationError(f"{self.job_id}.requests must contain at least one JobRequest.")
        if not isinstance(self.requests, tuple):
            object.__setattr__(self, "requests", tuple(self.requests))

    @property
    def unthrottled_duration_ms(self) -> int:
        return sum(r.unthrottled_span_ms for r in self.requests) + self.post_compute_ms

    @property
    def earliest_possible_finish_ms(self) -> int:
        return self.arrival_ms + self.unthrottled_duration_ms

    @classmethod
    def from_dict(cls, raw: Mapping[str, Any]) -> "Job":
        if not isinstance(raw, Mapping):
            raise ValidationError("Each job must be a JSON object.")
        raw_reqs = raw.get("requests")
        if not isinstance(raw_reqs, list) or not raw_reqs:
            raise ValidationError(f"Job {raw.get('job_id')!r} must have a non-empty 'requests' list.")
        return cls(
            job_id=raw.get("job_id"),
            agent_id=raw.get("agent_id", raw.get("job_id")),
            arrival_ms=raw.get("arrival_ms"),
            deadline_ms=raw.get("deadline_ms"),
            requests=tuple(JobRequest.from_dict(r) for r in raw_reqs),
            post_compute_ms=raw.get("post_compute_ms", 0),
            provider_profile=raw.get("provider_profile"),
            metadata=dict(raw.get("metadata", {})),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "agent_id": self.agent_id,
            "arrival_ms": self.arrival_ms,
            "deadline_ms": self.deadline_ms,
            "post_compute_ms": self.post_compute_ms,
            "provider_profile": self.provider_profile,
            "requests": [r.to_dict() for r in self.requests],
        }


def sort_jobs(jobs: Sequence[Job]) -> list[Job]:
    """Deterministic FIFO ordering by (arrival_ms, job_id)."""
    seen_ids: set[str] = set()
    for job in jobs:
        if job.job_id in seen_ids:
            raise ValidationError(f"Duplicate job_id: {job.job_id!r}.")
        seen_ids.add(job.job_id)
    return sorted(jobs, key=lambda j: (j.arrival_ms, j.job_id))


def is_fixed_order_eligible(jobs: Sequence[Job]) -> bool:
    """True iff every job has exactly 1 request with pre_compute_ms == 0.

    Only fixed-order traces are guaranteed monotonic under Mode C paced quota search.
    Multi-request jobs can reorder dynamically when throttling delays earlier jobs, so
    Mode C uses a documented upward grid scan instead of binary search on those traces.
    """
    return all(len(j.requests) == 1 and j.requests[0].pre_compute_ms == 0 for j in jobs)


def job_from_flat_event(raw: Mapping[str, Any], *, default_deadline_ms: int | None = None) -> Job:
    """Single-request adapter for flat CSV/JSON rows without a nested requests array."""
    if not isinstance(raw, Mapping):
        raise ValidationError("Each flat event must be a JSON object.")
    req_id = require_non_empty_str(raw.get("request_id"), "request_id")
    job_id = raw.get("job_id") or f"job_{req_id}"
    agent_id = raw.get("agent_id") or job_id
    arrival = require_int(raw.get("arrival_ms"), f"{req_id}.arrival_ms", min_value=0)
    duration = require_int(
        raw.get("duration_ms", raw.get("model_latency_ms")),
        f"{req_id}.duration_ms",
        min_value=0,
    )
    deadline_raw = raw.get("deadline_ms", default_deadline_ms)
    if deadline_raw is None:
        raise ValidationError(f"{req_id}.deadline_ms is required.")
    deadline = require_int(deadline_raw, f"{req_id}.deadline_ms", min_value=0)
    req = JobRequest(
        request_id=req_id,
        pre_compute_ms=0,
        model_latency_ms=duration,
        input_tokens=raw.get("input_tokens"),
        estimated_input_tokens=raw.get("estimated_input_tokens", raw.get("input_tokens")),
        output_tokens=raw.get("output_tokens"),
        max_output_tokens=raw.get("max_output_tokens"),
        cached_tokens=raw.get("cached_tokens", 0),
        tool_calls=raw.get("tool_calls", 0),
        best_of=raw.get("best_of", 1),
        model=raw.get("model", "gpt-4o"),
    )
    return Job(
        job_id=job_id,
        agent_id=agent_id,
        arrival_ms=arrival,
        deadline_ms=deadline,
        requests=(req,),
        post_compute_ms=0,
        provider_profile=raw.get("provider_profile"),
    )


def validate_jobs_strict(jobs: Sequence[Job]) -> list[Job]:
    """Validate uniqueness of job_ids and request_ids and return deterministically sorted jobs."""
    sorted_list = sort_jobs(jobs)
    seen_req_ids: set[str] = set()
    for job in sorted_list:
        for req in job.requests:
            if req.request_id in seen_req_ids:
                raise ValidationError(f"Duplicate request_id: {req.request_id!r}.")
            seen_req_ids.add(req.request_id)
    return sorted_list
