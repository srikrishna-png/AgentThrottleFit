"""Strict validation helpers for AgentThrottleFit workload inputs."""

from __future__ import annotations

from typing import Any


class ValidationError(ValueError):
    """Raised when a workload trace, job, request, or config fails strict validation."""


def require_int(value: Any, name: str, *, min_value: int = 0, max_value: int | None = None) -> int:
    """Require a true Python int (reject bool, float, str, None)."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValidationError(f"{name} must be an integer (got {type(value).__name__}: {value!r}).")
    if value < min_value:
        raise ValidationError(f"{name} must be >= {min_value} (got {value}).")
    if max_value is not None and value > max_value:
        raise ValidationError(f"{name} must be <= {max_value} (got {value}).")
    return value


def require_non_empty_str(value: Any, name: str) -> str:
    """Require a non-empty stripped string."""
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"{name} must be a non-empty string (got {value!r}).")
    return value.strip()


def require_positive_fraction(num: Any, den: Any, name: str) -> tuple[int, int]:
    """Validate an exact rational ratio 0 < num/den <= 1."""
    n = require_int(num, f"{name}.num", min_value=1)
    d = require_int(den, f"{name}.den", min_value=1)
    if n > d:
        raise ValidationError(f"{name} must be <= 1 (got {n}/{d}).")
    return n, d


def require_non_negative_float(value: Any, name: str) -> float:
    """Require a finite non-negative number (reject bool)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f"{name} must be a number (got {type(value).__name__}: {value!r}).")
    f = float(value)
    if f < 0 or f != f or f == float("inf"):
        raise ValidationError(f"{name} must be finite and >= 0 (got {value!r}).")
    return f
