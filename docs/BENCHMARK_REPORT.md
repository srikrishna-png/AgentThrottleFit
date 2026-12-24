# AgentThrottleFit — Benchmark Report

Generated: `2026-12-24T15:36:50.438410+00:00` · Python `3.14.0` · `M = 50,000` events · `1` warmup + `5` timed runs averaged.

## Suite C1 — Strict-FIFO Sliding Window Quota (`[1, 1,000,000]` TPM)

| Case | True Q* (TPM) | Binary Calls | Binary ms | p95 Check ms | Solves/s | Exp Calls | Linear Calls* | Linear ms* | Speedup | Cut % |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1% (~10K TPM) | 9,934 | 21 | 2991.281 | 176.0571 | 0.34 | 29 | 9,934* | 40,454.3* | 473.0× | 99.7886% |
| 50% (~500K TPM) | 496,700 | 21 | 3355.345 | 201.3402 | 0.3 | 39 | 496,700* | 49,022.9* | 23,652.4× | 99.9958% |
| 99% (~990K TPM) | 983,466 | 21 | 3203.832 | 176.1373 | 0.31 | 41 | 983,466* | 56,984.0* | 46,831.7× | 99.9979% |

*\*Linear scan is capped at `500` probes; full calls and times are conservative extrapolations (`avg_probe_ms × (Q* − LO + 1)`).*

## Suite A — AES Concurrency (`[1, 10,000]` workers, `heapq` FIFO)

- True `C_min`: **`197`** AES
- Binary: **`15` calls**, `703.888 ms`, `p95 = 61.4445 ms`
- Exponential: **`17` calls**, `436.097 ms`
- Linear (est.): **`197` calls**, `4258.98 ms`

## Suite B — Conservative Safe Concurrency Ceiling (Prefix Sums)

- Precompute (`50,000` events → `5,000` agents): **`131.429 ms`**
- True `C_max`: **`2500`** AES
- Binary probe loop (`O(W_count)` per probe): **`14` calls**, **`0.01 ms`**
- Linear probe loop: **`2501` calls**, `1.198 ms`

## Charts
- `benchmarks/charts/calls_vs_range.png`
- `benchmarks/charts/time_vs_range.png`
- `benchmarks/charts/position_invariance.png`

> **Position-invariance note:** Moving `Q*` from 1% to 99% changes **probe count/runtime slightly** (especially for exponential search, which thrives near `LO`), never the feasibility function's correctness.
