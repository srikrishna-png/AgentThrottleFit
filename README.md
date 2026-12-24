# AgentThrottleFit

> **AI-Agent Workload Capacity & Safe Concurrency Optimizer** — replay timestamped agent traces against versioned OpenAI and Azure OpenAI rate-limit semantics to find the safe operating range of **Agent Execution Slots (`AES`)** and **API quota**, backed by formal monotonicity proofs, counterexamples, and boundary certificates.

Zero Docker · Pure Python solver core · FastAPI · MongoDB · React 18 + Vite + Tailwind v4 + Chart.js.

---

## Why AgentThrottleFit Exists

Teams running autonomous AI agents get hit by `429 Too Many Requests` storms or massively overpay for reserved quota because **pre-flight admission differs from billing dashboards**, **concurrency and rate limits interact**, and **FIFO/multi-request scheduling breaks naive assumptions**.

Existing tools cover adjacent pieces:
- **Azure PTU Calculator** estimates steady-state PTUs from averages — not timestamped trace replay.
- **Metrum Agentic Bench** benchmarks live sandbox execution — not offline quota search.
- **LiteLLM / Portkey** throttle at runtime — not pre-deployment safe-range planning.

AgentThrottleFit fills that gap with a **deterministic, explainable, proof-backed pre-deployment optimizer** (and never claims to replace Microsoft's official PTU Calculator).

---

## Architecture

```mermaid
flowchart TD
    subgraph Frontend ["React 18 + Vite 6 + Tailwind v4 (6 Tabs)"]
        T1["1. Safe Range Planner + What-If"]
        T2["2. Trace Replay & FIFO Bunching"]
        T3["3. Algorithm Trace & Time-Travel"]
        T4["4. Benchmarks (50k × 1M)"]
        T5["5. Edge Cases, Counterexamples & Fuzz"]
        T6["6. Datasets, History & Docs"]
    end

    subgraph Backend ["FastAPI + Pure Python Core (backend/algo/)"]
        S["Versioned Semantics\n(openai · azure_payg · azure_ptu · generic_limiters)"]
        MA["Mode A — heapq FIFO (C_min)"]
        MB["Mode B — Prefix-Sum Envelope (C_max)"]
        MC["Mode C1/C2 — Strict-FIFO SW / Exact-Int TB (Q_min)"]
        PL["Planner — Joint Combined Replay\n+ Split Q_min_envelope & Q_min_paced"]
        DB[("MongoDB Atlas M0 / Local")]
    end

    Frontend --> Backend
    S --> MA & MB & MC --> PL
    Backend --> DB
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/PROOFS.md](docs/PROOFS.md) for full details and counterexamples.

---

## Versioned Provider Semantics

| Profile ID | Version | Confidence | Rule | RPM Coupling |
| :--- | :--- | :--- | :--- | :--- |
| `openai_preflight` | `2026-01` | `documented` | `max(estimated_input_tokens, max_output_tokens)` (60s TPM) | Independent `RPM` |
| `azure_payg_predeploy_plan` | `2026-predeploy` | `observed` | `(estimated_input_tokens + max_output_tokens) × best_of` (60s TPM only) | Derived from `TPM` + `1s`/`10s` RPM burst |
| `azure_payg_foundry_consumption` | `2026-foundry` | `documented` | Historical consumption only (`input_tokens + output_tokens`) | Derived from `TPM` + `1s`/`10s` RPM burst |
| `azure_ptu_weighted` | `2026-ptu-v1` | `user_configured` | Separate `model_specific_ptu_estimator` (editable JSON weights) | N/A |
| `actual_usage_baseline` | `comparison` | `documented` | Billing/dashboard comparison baseline only | N/A |

---

## Formal Proofs & Non-Monotonic Counterexamples (All Executable)

- **Mode A (`floor-mid`):** `heapq` FIFO componentwise dominance on `(arrival_ms, job_id)` order. Exact minimum for FIFO dispatch (not NP-hard global optimum).
- **Mode B (`ceil-mid`):** **Conservative Safe Concurrency Ceiling (Unshifted Timing Assumption)** with separate `S^T_{c,w}` / `S^R_{c,w}` prefix sums (`O(W_count)` per probe).
- **Mode C1 (`floor-mid`, fixed-order only):** Strict-FIFO chronological sliding window (`deque`, gate `s_q ≥ s_{q−1}`).
- **Mode C2 (`floor-mid`, fixed-order only):** Exact scaled-integer continuous token bucket (zero float drift), proven by contradiction at `t = s_q`.
- **Multi-request guard:** When `len(requests) > 1` or `pre_compute_ms > 0`, Mode C **disables binary search** and runs an upward grid scan because dynamic interleaving across `≥ 2` workers can swap request order (`Q = 80` passes `{A: 140s, B: 160s}` while `Q = 90` fails `{A: 150s, B: 115s}`!).
- **Mandatory Final Joint Combined Replay:** Always checks `[C_min, C_max]` with both worker slots and rate-limit waits, reporting `JOINTLY_VALID`, `JOINTLY_VALID_SUBRANGE`, `JOINTLY_INFEASIBLE_UNDER_QUOTA`, `GAP_REQUIRES_Q`, or `INFEASIBLE`.

---

## Benchmark Highlights (`M = 50,000` events, Python `3.14.0`, 1 warmup + 5 timed runs)

| Suite C1 Case (`[1, 1,000,000]` TPM) | True `Q*` | Binary Calls | Binary ms | p95 Check ms | Linear Calls* | Speedup | Reduction |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1% (`~10K` TPM) | 9,934 | 21 | 2,991.3 | 176.1 | 9,934* | 473.0× | 99.7886% |
| 50% (`~500K` TPM) | 496,700 | 21 | 3,355.3 | 201.3 | 496,700* | 23,652.4× | 99.9958% |
| 99% (`~990K` TPM) | 983,466 | 21 | 3,203.8 | 176.1 | 983,466* | **46,831.7×** | **99.9979%** |

- **Suite A (`[1, 10,000]` AES):** `C_min = 197` · Binary `15` calls (`703.9 ms`) · Exp `17` calls (`436.1 ms`) vs Linear est. `197` calls (`4,259 ms`).
- **Suite B (`50,000` events → `5,000` agents):** Precompute `131.4 ms` · Binary **`14` calls in `0.01 ms`** vs Linear `2,501` calls (`1.2 ms`).

*\*Linear scan capped at `500` probes; full counts/times are conservative extrapolations. See [docs/BENCHMARK_REPORT.md](docs/BENCHMARK_REPORT.md).*

![Calls vs Range](benchmarks/charts/calls_vs_range.png)
![Time vs Range](benchmarks/charts/time_vs_range.png)
![Position Invariance](benchmarks/charts/position_invariance.png)

---

## Local Setup (Zero Docker)

```powershell
# 1. Backend
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Copy-Item .env.example .env   # set MONGODB_URI (local MongoDB or Atlas M0)

# Run tests (pure Python + API; isolated DB test skips cleanly if mongod is off)
.\.venv\Scripts\python.exe -m pytest -v

# Start FastAPI
.\.venv\Scripts\uvicorn.exe backend.main:app --reload --port 8000

# 2. Frontend (separate terminal)
cd frontend
npm ci
npm run test:golden   # verifies clientSim.js parity against Python golden vectors
npm run dev           # http://localhost:5173 (proxies /api -> 127.0.0.1:8000)
```

### Vercel Deployment (Zero Docker)
- Import repo with Root Directory blank, Framework Preset **`Other`** (`vercel.json` builds `frontend/dist` and deploys `api/index.py`).
- Set `MONGODB_URI` (Atlas M0 Free Sandbox) and `MONGODB_DB=agentthrottlefit`.
- Default HTTP upload cap is **`4.5 MB`** (matching Vercel's default body cap; `50,000`-event benchmarks generate locally/server-side).
