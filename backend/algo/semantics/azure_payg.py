"""Azure OpenAI PAYG rate-limit semantics (versioned, explicit doc nuance).

Important distinction:
- Pre-deployment planning MUST use conservative pre-flight estimation:
  (estimated_input_tokens + max_output_tokens) * best_of
  (matches troubleshooting / Dev Proxy docs so planning cannot undercount).
- Foundry consumption replay tracks actual (input_tokens + output_tokens) for
  reconstructing historical usage only — never labeled pre-flight admission.
- TPM is ALWAYS applied over a 60-second window ONLY. Short windows (1s or 10s)
  apply to RPM burst checks ONLY, derived proportionally from TPM.
"""

from __future__ import annotations

from ..schema import require_int
from ..workload import JobRequest

PREDEPLOY_PROFILE_ID = "azure_payg_predeploy_plan"
PREDEPLOY_VERSION = "2026-predeploy"
PREDEPLOY_CONFIDENCE = "observed"

FOUNDRY_PROFILE_ID = "azure_payg_foundry_consumption"
FOUNDRY_VERSION = "2026-foundry"
FOUNDRY_CONFIDENCE = "documented"

TOKEN_WINDOW_MS = 60_000
RPM_WINDOW_MS = 60_000
DEFAULT_SHORT_RPM_WINDOW_MS = 10_000  # 1s or 10s burst check (RPM ONLY, never TPM!)


def predeploy_accounted_tokens(req: JobRequest) -> int:
    """Conservative pre-flight estimate: (estimated_input_tokens + max_output_tokens) * best_of."""
    return (req.estimated_input_tokens + req.max_output_tokens) * req.best_of


def foundry_consumption_tokens(req: JobRequest) -> int:
    """Historical consumption only: actual input_tokens + output_tokens (not pre-flight admission)."""
    return req.input_tokens + req.output_tokens


def derive_rpm_from_tpm(tpm: int, rpm_per_1k_tpm: int) -> int:
    """Azure derives RPM proportionally from TPM (non-decreasing in tpm)."""
    require_int(tpm, "tpm", min_value=1)
    require_int(rpm_per_1k_tpm, "rpm_per_1k_tpm", min_value=1)
    return max(1, (tpm * rpm_per_1k_tpm) // 1000)


def short_rpm_windows(rpm: int, burst_window_ms: int = DEFAULT_SHORT_RPM_WINDOW_MS) -> tuple[tuple[int, int], ...]:
    """Return 60s RPM window plus optional short burst window (1s or 10s), RPM ONLY."""
    require_int(rpm, "rpm", min_value=1)
    require_int(burst_window_ms, "burst_window_ms", min_value=1000, max_value=60_000)
    if burst_window_ms == RPM_WINDOW_MS:
        return ((RPM_WINDOW_MS, rpm),)
    burst_rpm = max(1, (rpm * burst_window_ms + RPM_WINDOW_MS - 1) // RPM_WINDOW_MS)
    return ((RPM_WINDOW_MS, rpm), (burst_window_ms, burst_rpm))
