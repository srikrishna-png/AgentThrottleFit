"""OpenAI direct rate-limit accounting semantics (documented, version 2026-01).

OpenAI evaluates TPM pre-flight using the greater of estimated input tokens
(derived from prompt text) and max_output_tokens / max_completion_tokens.
RPM is configured independently from TPM.
"""

from __future__ import annotations

from ..workload import JobRequest

PROFILE_ID = "openai_preflight"
VERSION = "2026-01"
CONFIDENCE = "documented"
TOKEN_WINDOW_MS = 60_000
RPM_WINDOW_MS = 60_000


def accounted_tokens(req: JobRequest) -> int:
    """Return pre-flight reserved tokens: max(estimated_input_tokens, max_output_tokens)."""
    return max(req.estimated_input_tokens, req.max_output_tokens)


def derive_rpm(tpm: int, *, fixed_rpm: int, rpm_per_1k_tpm: int | None = None) -> int:
    """OpenAI RPM is independent of TPM."""
    return fixed_rpm


def short_rpm_windows(rpm: int) -> tuple[tuple[int, int], ...]:
    """No extra sub-minute burst cap imposed by default in this profile."""
    return ((RPM_WINDOW_MS, rpm),)
