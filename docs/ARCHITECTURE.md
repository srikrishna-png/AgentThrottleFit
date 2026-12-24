# AgentThrottleFit — Architecture Guide

> Pure-Python solver core (`backend/algo/`), versioned provider semantics (`backend/algo/semantics/`), MongoDB persistence (`backend/db/`), FastAPI REST API (`backend/api/`), and a lazy-loaded 6-tab React 18 frontend (`frontend/`). Zero Docker.

## Layered Architecture

```mermaid
flowchart TD
    UI["React 18 + Vite 6 + Tailwind v4 + Chart.js\n(6 tabs · clientSim.js verified vs golden JSON)"]
    API["FastAPI + GZip(500) + Server-Timing"]
    WT["Workload Trace Engine\nAESConfig · Job → [JobRequest]"]
    SEM["Provider Semantics\nopenai · azure_payg · azure_ptu · generic_limiters"]
    MODES["Mode A (heapq FIFO) · Mode B (prefix-sum envelope)\nMode C1 (strict-FIFO SW) · Mode C2 (exact-int TB)"]
    PLAN["Planner\n[C_min, C_max] + Joint Combined Replay + Split Q_min"]
    DB[("MongoDB Atlas M0 / Local\ntraces · trace_jobs · plan_runs · benchmark_results")]

    UI --> API
    API --> WT --> SEM --> MODES --> PLAN
    API --> DB
```

## Key Design Decisions
- **Common resource unit (`AES`):** 1 Agent Execution Slot = 1 sandbox worker (default; configurable mapping in `AESConfig`).
- **Unified workload schema:** every mode and joint replay consumes `Job` → ordered `JobRequest[]` (`pre_compute_ms`, `model_latency_ms`, `post_compute_ms`), with worker-held pacing waits.
- **No silent fallbacks:** unknown `provider_profile` or PTU model raises `ValidationError`.
- **No future-data leakage:** actual `output_tokens` are used only in historical consumption/comparison profiles, never pre-flight admission.
- **Honest Mode C split:** proven `binary_search_min` on fixed-order traces; upward grid scan (`"smallest passing grid value"`) on multi-request / `pre_compute_ms > 0` traces.
- **Authoritative Python core:** `frontend/src/utils/clientSim.js` is validated against `tests/golden/vectors.json`.
- **Cache key:** `(db_name, trace_id, trace_version, profile_key, solver_version)`.
- **Zero-Docker deployment:** Vercel (`frontend/dist` + `api/index.py`) or Vercel frontend + Render/Railway FastAPI + MongoDB Atlas M0. Default HTTP upload cap is `4.5 MB` (matching Vercel default body size); `50,000`-event benchmark traces are generated locally/server-side.
