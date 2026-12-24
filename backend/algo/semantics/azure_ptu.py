"""Model-specific Azure PTU capacity estimator (separate from sliding-window admission).

Loads versioned per-model throughput weights and cache policies from model_ptu_config.json.
Fails loudly on unknown models rather than falling back to universal constants.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Sequence

from ..schema import ValidationError
from ..workload import JobRequest

PROFILE_ID = "azure_ptu_weighted"
CONFIG_PATH = Path(__file__).with_name("model_ptu_config.json")


@dataclass(frozen=True)
class ModelPTUConfig:
    model: str
    version: str
    confidence: str
    rpm_per_1k_tpm: int
    input_weight: int
    output_weight: int
    cached_input_weight: int
    tokens_per_ptu: int
    min_ptu: int
    ptu_step: int
    monthly_usd_per_ptu: float
    cache_policy: str


def load_ptu_registry(path: Path = CONFIG_PATH) -> dict[str, ModelPTUConfig]:
    data = json.loads(path.read_text(encoding="utf-8"))
    version = data["version"]
    confidence = data["confidence"]
    registry: dict[str, ModelPTUConfig] = {}
    for model_name, cfg in data["models"].items():
        registry[model_name] = ModelPTUConfig(
            model=model_name,
            version=version,
            confidence=confidence,
            rpm_per_1k_tpm=int(cfg["rpm_per_1k_tpm"]),
            input_weight=int(cfg["input_weight"]),
            output_weight=int(cfg["output_weight"]),
            cached_input_weight=int(cfg["cached_input_weight"]),
            tokens_per_ptu=int(cfg["tokens_per_ptu"]),
            min_ptu=int(cfg["min_ptu"]),
            ptu_step=int(cfg["ptu_step"]),
            monthly_usd_per_ptu=float(cfg["monthly_usd_per_ptu"]),
            cache_policy=str(cfg["cache_policy"]),
        )
    return registry


_REGISTRY = load_ptu_registry()


def get_model_ptu_config(model: str) -> ModelPTUConfig:
    if model not in _REGISTRY:
        known = ", ".join(sorted(_REGISTRY))
        raise ValidationError(f"Unknown PTU model {model!r}. Known models: {known}.")
    return _REGISTRY[model]


def list_model_configs() -> list[ModelPTUConfig]:
    return [cfg for _, cfg in sorted(_REGISTRY.items())]


def model_specific_ptu_estimator(
    requests: Sequence[JobRequest],
    *,
    model: str,
    window_minutes: float,
    headroom_multiplier: float = 1.0,
) -> dict[str, object]:
    """Estimate required PTUs from normalized model-weighted token throughput.

    Explicitly NOT a sliding-window admission simulator.
    """
    cfg = get_model_ptu_config(model)
    if window_minutes <= 0:
        raise ValidationError("window_minutes must be > 0.")
    if headroom_multiplier < 1.0:
        raise ValidationError("headroom_multiplier must be >= 1.0.")

    uncached_in = sum(r.input_tokens - r.cached_tokens for r in requests)
    cached_in = sum(r.cached_tokens for r in requests)
    out_tok = sum(r.output_tokens for r in requests)

    normalized_total = (
        uncached_in * cfg.input_weight
        + cached_in * cfg.cached_input_weight
        + out_tok * cfg.output_weight
    )
    normalized_per_min = (normalized_total / window_minutes) * headroom_multiplier
    raw_ptu = normalized_per_min / cfg.tokens_per_ptu

    if raw_ptu <= 0:
        recommended_ptu = 0
    else:
        import math

        steps = math.ceil(max(raw_ptu, cfg.min_ptu) / cfg.ptu_step)
        recommended_ptu = steps * cfg.ptu_step

    return {
        "estimator": "model_specific_ptu_estimator",
        "model": cfg.model,
        "version": cfg.version,
        "confidence": cfg.confidence,
        "cache_policy": cfg.cache_policy,
        "weights": {
            "input_weight": cfg.input_weight,
            "output_weight": cfg.output_weight,
            "cached_input_weight": cfg.cached_input_weight,
            "tokens_per_ptu_per_min": cfg.tokens_per_ptu,
        },
        "window_minutes": window_minutes,
        "headroom_multiplier": headroom_multiplier,
        "uncached_input_tokens": uncached_in,
        "cached_input_tokens": cached_in,
        "output_tokens": out_tok,
        "normalized_tokens_total": normalized_total,
        "normalized_tokens_per_min": round(normalized_per_min, 2),
        "raw_ptu_estimate": round(raw_ptu, 3),
        "recommended_ptu": recommended_ptu,
        "estimated_monthly_usd": round(recommended_ptu * cfg.monthly_usd_per_ptu, 2),
        "disclaimer": (
            "Separate normalized-throughput estimator using editable config weights; "
            "not a sliding-window admission simulator and not a replacement for Microsoft's official PTU Calculator."
        ),
    }
