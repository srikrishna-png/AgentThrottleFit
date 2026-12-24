"""Strict registry of versioned provider accounting profiles (zero silent fallback)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from .schema import ValidationError
from .semantics import azure_payg, azure_ptu, openai
from .workload import JobRequest


@dataclass(frozen=True)
class ProviderProfile:
    profile_id: str
    display_name: str
    version: str
    confidence: str  # "documented" | "observed" | "user_configured"
    role: str  # "admission_sim" | "historical_consumption" | "ptu_estimator" | "comparison_only"
    formula_label: str
    token_window_ms: int
    rpm_coupled_to_tpm: bool
    supports_short_rpm_burst: bool
    default_short_rpm_window_ms: int
    is_predeploy_safe: bool
    notes: str
    account_tokens: Callable[[JobRequest], int] | None

    def to_metadata(self) -> dict[str, object]:
        return {
            "profile_id": self.profile_id,
            "display_name": self.display_name,
            "version": self.version,
            "confidence": self.confidence,
            "role": self.role,
            "formula_label": self.formula_label,
            "token_window_ms": self.token_window_ms,
            "rpm_coupled_to_tpm": self.rpm_coupled_to_tpm,
            "supports_short_rpm_burst": self.supports_short_rpm_burst,
            "default_short_rpm_window_ms": self.default_short_rpm_window_ms,
            "is_predeploy_safe": self.is_predeploy_safe,
            "notes": self.notes,
        }

    def derive_rpm_limits(
        self,
        tpm: int,
        *,
        model: str = "gpt-4o",
        fixed_rpm: int | None = None,
        short_rpm_window_ms: int | None = None,
    ) -> tuple[tuple[int, int], ...]:
        """Return tuple of (window_ms, max_requests) RPM limits (never TPM short windows)."""
        if self.rpm_coupled_to_tpm:
            model_cfg = azure_ptu.get_model_ptu_config(model)
            rpm_60s = azure_payg.derive_rpm_from_tpm(tpm, model_cfg.rpm_per_1k_tpm)
            burst_ms = short_rpm_window_ms or self.default_short_rpm_window_ms
            return azure_payg.short_rpm_windows(rpm_60s, burst_ms)
        if fixed_rpm is None:
            raise ValidationError(f"Profile {self.profile_id!r} requires an explicit fixed_rpm.")
        return openai.short_rpm_windows(fixed_rpm)


def _actual_tokens(req: JobRequest) -> int:
    return req.input_tokens + req.output_tokens


_PROFILES: dict[str, ProviderProfile] = {
    "openai_preflight": ProviderProfile(
        profile_id="openai_preflight",
        display_name="OpenAI Direct Pre-Flight",
        version=openai.VERSION,
        confidence=openai.CONFIDENCE,
        role="admission_sim",
        formula_label="max(estimated_input_tokens, max_output_tokens)",
        token_window_ms=openai.TOKEN_WINDOW_MS,
        rpm_coupled_to_tpm=False,
        supports_short_rpm_burst=False,
        default_short_rpm_window_ms=openai.RPM_WINDOW_MS,
        is_predeploy_safe=True,
        notes=(
            "Matches OpenAI rate-limit pre-flight guidance: evaluates the larger of "
            "estimated input tokens and max_output_tokens over a 60s TPM window. RPM is independent."
        ),
        account_tokens=openai.accounted_tokens,
    ),
    "azure_payg_predeploy_plan": ProviderProfile(
        profile_id="azure_payg_predeploy_plan",
        display_name="Azure PAYG Pre-Deploy (Conservative)",
        version=azure_payg.PREDEPLOY_VERSION,
        confidence=azure_payg.PREDEPLOY_CONFIDENCE,
        role="admission_sim",
        formula_label="(estimated_input_tokens + max_output_tokens) × best_of",
        token_window_ms=azure_payg.TOKEN_WINDOW_MS,
        rpm_coupled_to_tpm=True,
        supports_short_rpm_burst=True,
        default_short_rpm_window_ms=azure_payg.DEFAULT_SHORT_RPM_WINDOW_MS,
        is_predeploy_safe=True,
        notes=(
            "Conservative planning default matching Dev Proxy / troubleshooting estimates. "
            "TPM is 60s only; RPM (60s + 1s/10s burst check) is derived proportionally from TPM."
        ),
        account_tokens=azure_payg.predeploy_accounted_tokens,
    ),
    "azure_payg_foundry_consumption": ProviderProfile(
        profile_id="azure_payg_foundry_consumption",
        display_name="Azure Foundry Actual Consumption Replay",
        version=azure_payg.FOUNDRY_VERSION,
        confidence=azure_payg.FOUNDRY_CONFIDENCE,
        role="historical_consumption",
        formula_label="input_tokens + output_tokens (historical only)",
        token_window_ms=azure_payg.TOKEN_WINDOW_MS,
        rpm_coupled_to_tpm=True,
        supports_short_rpm_burst=True,
        default_short_rpm_window_ms=azure_payg.DEFAULT_SHORT_RPM_WINDOW_MS,
        is_predeploy_safe=False,
        notes=(
            "Reconstructs historical consumption using observed input + output tokens per Foundry "
            "quota docs. Not labeled as pre-flight admission because output tokens are unknown before generation."
        ),
        account_tokens=azure_payg.foundry_consumption_tokens,
    ),
    "azure_ptu_weighted": ProviderProfile(
        profile_id="azure_ptu_weighted",
        display_name="Azure PTU Capacity Estimator (Separate)",
        version="2026-ptu-v1",
        confidence="user_configured",
        role="ptu_estimator",
        formula_label="model_specific_ptu_estimator(weights from JSON config)",
        token_window_ms=60_000,
        rpm_coupled_to_tpm=True,
        supports_short_rpm_burst=False,
        default_short_rpm_window_ms=60_000,
        is_predeploy_safe=True,
        notes=(
            "Separate normalized-throughput estimator using model-specific config weights. "
            "Never routed through sliding-window or token-bucket admission simulation."
        ),
        account_tokens=None,
    ),
    "actual_usage_baseline": ProviderProfile(
        profile_id="actual_usage_baseline",
        display_name="Actual Usage Baseline (Billing Comparison)",
        version="comparison",
        confidence="documented",
        role="comparison_only",
        formula_label="input_tokens + output_tokens (billing/dashboard view)",
        token_window_ms=60_000,
        rpm_coupled_to_tpm=False,
        supports_short_rpm_burst=False,
        default_short_rpm_window_ms=60_000,
        is_predeploy_safe=False,
        notes="Billing/dashboard comparison baseline only — NOT an admission simulator.",
        account_tokens=_actual_tokens,
    ),
}


def get_profile(profile_id: str) -> ProviderProfile:
    """Strict lookup: raises ValidationError on unknown profile (zero silent fallback)."""
    if profile_id not in _PROFILES:
        known = ", ".join(sorted(_PROFILES))
        raise ValidationError(f"Unknown provider_profile {profile_id!r}. Valid profiles: {known}.")
    return _PROFILES[profile_id]


def get_admission_profile(profile_id: str) -> ProviderProfile:
    """Require a profile valid for admission/consumption simulation (excludes PTU)."""
    profile = get_profile(profile_id)
    if profile.account_tokens is None:
        raise ValidationError(
            f"Profile {profile_id!r} ({profile.role}) cannot be used in admission/quota simulation. "
            "Use model_specific_ptu_estimator instead."
        )
    return profile


def list_profiles() -> list[ProviderProfile]:
    return list(_PROFILES.values())
