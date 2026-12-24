# AgentThrottleFit — Formal Monotonicity Proofs & Verified Counterexamples

This document locks the exact scope where Binary Search on Answer is mathematically valid — and explicitly lists every counterexample where it is **invalid**.

## 1. Mode A — Minimum AES Concurrency (`floor-mid`)
- **Policy:** Identical independent workers (`1 AES = 1 sandbox`), fixed FIFO dispatch in deterministic `(arrival_ms, job_id)` order, no shared contention, fixed unthrottled job duration `d_j = ∑(pre_compute_ms + model_latency_ms) + post_compute_ms`.
- **Predicate:** `P_A(c) = [∀j: finish_j(c) ≤ deadline_j]`.
- **Theorem (Componentwise Dominance):** Let `F(c) = (f_1 ≤ … ≤ f_c)` be the sorted worker-free-time vector after processing the first `k` jobs. Adding one worker introduces `0`, so initially `F(c+1)_i ≤ F(c)_i` for all `1 ≤ i ≤ c`. For job `k+1`, both schedules assign it to their smallest element `f_1`, replacing `f_1` with `max(f_1, a_{k+1}) + d_{k+1}` and re-sorting. Because `max(·, a) + d` and sorting preserve componentwise `≤`, the invariant persists for every job. Therefore `finish_j(c+1) ≤ finish_j(c)` for all `j`, so `P_A(c)` is `F…FT…T`. ∎
- **Scope note:** Exact minimum for FIFO dispatch — **not** NP-hard global optimal scheduling (`P||C_max`).

## 2. Mode B — Conservative Unthrottled Timing-Envelope Ceiling (`ceil-mid`)
- **Window definition:** Sliding windows of length `w` (`60s` for TPM; `60s` plus optional `1s`/`10s` for RPM **only**). TPM is **never** compared against `1s`/`10s` token peaks.
- **Explicit assumption:** Per-agent timing is unshifted (does not move due to queuing, throttling, or retries).
- **Theorem:** Define separate top-`c` sets `S^T_{c,w} = TopC(t_i(w))` and `S^R_{c,w} = TopC(r_i(w))`. Non-negative contributions and greedy nesting `S_c ⊆ S_{c+1}` imply `E_T(c+1, w) ≥ E_T(c, w)` and `E_R(c+1, w) ≥ E_R(c, w)` for all `w`. For Azure, `RPM(Q_T) = max(1, floor(Q_T × rpm_per_1k_tpm / 1000))` is non-decreasing in `Q_T`. Thus `P_B(c)` is `T…TF…F`. ∎
- **Non-monotonic counterexample (why raw FIFO is NOT Mode B):** `W = 10s, Q = 100`, `arr = [0, 0, 0, 11]s`, `dur = [15, 20, 1, 1]s`, `tok = [10, 10, 55, 55]`:
  - `c = 1 → FALSE (peak 110)`
  - `c = 2 → FALSE (peak 110)` *(Job 2 delayed into Job 3)*
  - `c = 3 → TRUE (peak 75)`

## 3. Mode C1 — Strict-FIFO Chronological Sliding Window (`floor-mid`, Fixed-Order Only)
- **Scope lock:** Requires **single-request jobs with `pre_compute_ms == 0`** (fixed request order) and the strict chronological admission gate **`s_j ≥ s_{j−1}`**. Do **not** reuse for out-of-order admission, independent per-worker limiters, multi-queue, priority policies, or dynamic multi-request jobs.
- **Theorem (`Q' > Q ⇒ s'_j ≤ s_j`):** Base `j = 0`: `c_0 ≤ Q < Q' ⇒ s'_0 = a_0 = s_0`. Inductive step: assume `s'_i ≤ s_i` for all `i < j` (and `F' ≤ F` componentwise across workers). Consider window `I = (s_j − W, s_j]`:
  - `A = {i < j : s_i > s_j − W}`, `A' = {i < j : s'_i > s_j − W}`.
  - No right-side entry because `s'_i ≤ s_i ≤ s_j` for every `i < j`.
  - No left-side entry because `s'_i > s_j − W ⇒ s_i ≥ s'_i > s_j − W`.
  - Hence `A' ⊆ A`, so `∑_{i ∈ A'} c_i ≤ ∑_{i ∈ A} c_i ≤ Q − c_j < Q' − c_j`. Same holds for RPM windows (with non-decreasing `RPM(Q') ≥ RPM(Q)`). Thus `s_j` is already feasible under `Q'`, so **`s'_j ≤ s_j`**. ∎
- **Non-monotonic counterexample #1 (omitting `s_j ≥ s_{j−1}`):** Tested in `edge_cases.py` (`ooo_sliding_window`) — omitting the chronological gate allows later requests to enter earlier gaps and delay existing requests.
- **Non-monotonic counterexample #2 (multi-request dynamic interleaving):** `W = 60s, c ≥ 2`, Job A `arr=20, dl=145, [(15,35,40), (30,40,10)]`, Job B `arr=30, dl=170, [(20,15,50), (30,5,60)]`:
  - `Q = 80 → A finishes 140 ≤ 145, B finishes 160 ≤ 170 (PASS)`
  - `Q = 90 → A finishes 150 > 145, B finishes 115 ≤ 170 (FAIL)`
  - Mitigation: Mode C detects `not is_fixed_order_eligible(jobs)`, disables binary search, and runs an upward grid scan labeled **"smallest passing grid value"**.

## 4. Mode C2 — Exact-Integer Continuous Token Bucket (`floor-mid`, Fixed-Order Only)
- **Arithmetic:** Scale all token quantities by `K = W_ms × α_den` (`0 < α = α_num / α_den ≤ 1`). `B_scaled = Q × W_ms × α_num`, `R_per_ms = Q × α_den`, `c_scaled = c_j × K`, exact integer `ceil` ms wait `(c_scaled − bal + R_per_ms − 1) // R_per_ms`. Residual retained; clamped only at `B_scaled` before deduction. Oversized check: `c_j > α × Q` (infeasible across range if `c_j > α × HI`).
- **Why global `bal'(t) ≥ bal(t)` is FALSE:** For `W = 60s, α = 1`, two `60`-token requests at `t = 0`: at `t = 59s`, `Q = 61` has already admitted req 1 (`bal' ≈ 1`), while `Q = 60` is still waiting (`bal = 59`).
- **Admission-Time Monotonicity Proof (Contradiction at `t = s_j`):**
  1. Assume `s'_i ≤ s_i` for all `i < j` (fixed request order, `s_j ≥ s_{j−1}`, `F' ≤ F` componentwise, `c_j ≤ B(Q) < B(Q')`).
  2. Suppose for contradiction that **`s'_j > s_j`**. At `t = s_j`, both schedules have deducted the **exact same prefix `{0, …, j−1}`** (because `s'_0 ≤ … ≤ s'_{j−1} ≤ s_{j−1} ≤ s_j < s'_j`), and request `j` is already ready in `Q'`.
  3. Let `u ∈ [0, s_j]` be the last time `≤ s_j` when `bal'` hit `B'` (`u = 0` always qualifies). Let `P ⊆ {0, …, j−1}` be the requests deducted from `bal'` in `[u, s_j]` after that reset.
  4. Since `u ≤ s'_i ≤ s_i ≤ s_j` for every `i ∈ P`, schedule `Q` also deducted every request in `P` inside `[u, s_j]`.
  5. Because `bal'` never capped in `(u, s_j]`, `bal'(s_j) ≥ B' + R'·(s_j − u) − ∑_{i ∈ P} c_i`, while `bal(s_j) ≤ B + R·(s_j − u) − ∑_{i ∈ P} c_i`.
  6. Subtracting gives `bal'(s_j) − bal(s_j) ≥ (B' − B) + (R' − R)·(s_j − u) > 0`, so `bal'(s_j) > bal(s_j) ≥ c_j` (and the same contradiction applies to every non-decreasing RPM bucket `RPM(Q') ≥ RPM(Q)`), contradicting `s'_j > s_j`. Hence **`s'_j ≤ s_j`**. ∎
