/**
 * Authoritative-mirror JS helpers for instant client-side What-If (traces <= 1,000 events).
 * Must match Python backend/algo outputs on shared tests/golden/vectors.json!
 */

export function accountTokens(req, profileId) {
  switch (profileId) {
    case "openai_preflight":
      return Math.max(req.estimated_input_tokens ?? req.input_tokens, req.max_output_tokens);
    case "azure_payg_predeploy_plan":
      return ((req.estimated_input_tokens ?? req.input_tokens) + req.max_output_tokens) * (req.best_of ?? 1);
    case "azure_payg_foundry_consumption":
    case "actual_usage_baseline":
      return req.input_tokens + req.output_tokens;
    default:
      throw new Error(`Unsupported profileId: ${profileId}`);
  }
}

export function sortJobsDeterministic(jobs) {
  return [...jobs].sort((a, b) => {
    if (a.arrival_ms !== b.arrival_ms) return a.arrival_ms - b.arrival_ms;
    return a.job_id < b.job_id ? -1 : a.job_id > b.job_id ? 1 : 0;
  });
}

export function jobDurationMs(job) {
  let sum = job.post_compute_ms ?? 0;
  for (const r of job.requests) {
    sum += (r.pre_compute_ms ?? 0) + (r.model_latency_ms ?? 0);
  }
  return sum;
}

class MinHeap {
  constructor() {
    this.a = [];
  }
  get size() {
    return this.a.length;
  }
  peek() {
    return this.a[0];
  }
  push(item) {
    this.a.push(item);
    let i = this.a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this._cmp(this.a[i], this.a[p]) >= 0) break;
      [this.a[i], this.a[p]] = [this.a[p], this.a[i]];
      i = p;
    }
  }
  pop() {
    const top = this.a[0];
    const last = this.a.pop();
    if (this.a.length > 0) {
      this.a[0] = last;
      let i = 0;
      while (true) {
        let l = 2 * i + 1;
        let r = 2 * i + 2;
        let m = i;
        if (l < this.a.length && this._cmp(this.a[l], this.a[m]) < 0) m = l;
        if (r < this.a.length && this._cmp(this.a[r], this.a[m]) < 0) m = r;
        if (m === i) break;
        [this.a[i], this.a[m]] = [this.a[m], this.a[i]];
        i = m;
      }
    }
    return top;
  }
  _cmp(x, y) {
    for (let k = 0; k < x.length; k++) {
      if (x[k] < y[k]) return -1;
      if (x[k] > y[k]) return 1;
    }
    return 0;
  }
}

export function simulateModeA(jobs, aesCount) {
  const sorted = sortJobsDeterministic(jobs);
  if (sorted.length === 0) return { feasible: true, makespan_ms: 0 };
  if (aesCount <= 0) return { feasible: false, makespan_ms: 0 };
  const heap = new MinHeap();
  for (let i = 0; i < aesCount; i++) heap.push([0, i]);
  let makespan = 0;
  for (const j of sorted) {
    const [freeT, wIdx] = heap.pop();
    const start = Math.max(j.arrival_ms, freeT);
    const finish = start + jobDurationMs(j);
    if (finish > j.deadline_ms) return { feasible: false, makespan_ms: finish };
    if (finish > makespan) makespan = finish;
    heap.push([finish, wIdx]);
  }
  return { feasible: true, makespan_ms: makespan };
}

export function solveModeAJS(jobs) {
  const sorted = sortJobsDeterministic(jobs);
  if (sorted.length === 0) return { status: "EMPTY_WORKLOAD", c_min_aes: 0 };
  for (const j of sorted) {
    if (j.arrival_ms + jobDurationMs(j) > j.deadline_ms) {
      return { status: "INFEASIBLE", c_min_aes: null };
    }
  }
  let lo = 1;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (simulateModeA(sorted, mid).feasible) hi = mid;
    else lo = mid + 1;
  }
  return { status: "OPTIMAL", c_min_aes: lo };
}

function earliestSlidingAdmit(dq, state, t0, cost, windowMs, quota) {
  const cutoff = t0 - windowMs;
  while (dq.length > state.head && dq[state.head][0] <= cutoff) {
    state.running -= dq[state.head][1];
    state.head++;
  }
  if (state.running + cost <= quota) return t0;
  const need = state.running + cost - quota;
  let freed = 0;
  for (let i = state.head; i < dq.length; i++) {
    freed += dq[i][1];
    if (freed >= need) return dq[i][0] + windowMs;
  }
  return t0;
}

export function simulateDynamicMultiRequestJS(jobs, aesCount, profileId, quotaTpm, rpmLimit = 100000, windowMs = 60000) {
  const sorted = sortJobsDeterministic(jobs);
  const byId = new Map(sorted.map((j) => [j.job_id, j]));
  for (const j of sorted) {
    for (const r of j.requests) {
      if (accountTokens(r, profileId) > quotaTpm) return { feasible: false, job_finishes: {} };
    }
  }
  const tokDq = [];
  const tokState = { head: 0, running: 0 };
  const rpmDq = [];
  const rpmState = { head: 0, running: 0 };
  const freeWorkers = new MinHeap();
  for (let i = 0; i < aesCount; i++) freeWorkers.push([0, i]);
  const readyHeap = new MinHeap();
  let nextIdx = 0;
  let prevAdmit = 0;
  const finishes = {};

  const fillWorkers = (upToMs) => {
    while (freeWorkers.size > 0 && nextIdx < sorted.length) {
      const j = sorted[nextIdx];
      const [freeT] = freeWorkers.peek();
      const startT = Math.max(j.arrival_ms, freeT);
      if (upToMs !== null && readyHeap.size > 0 && startT > readyHeap.peek()[0]) break;
      const [, wIdx] = freeWorkers.pop();
      nextIdx++;
      readyHeap.push([startT + (j.requests[0].pre_compute_ms ?? 0), j.job_id, 0, wIdx]);
    }
  };

  while (nextIdx < sorted.length || readyHeap.size > 0) {
    fillWorkers(readyHeap.size > 0 ? readyHeap.peek()[0] : null);
    if (readyHeap.size === 0) fillWorkers(null);
    const [readyMs, jobId, stepIdx, wIdx] = readyHeap.pop();
    const job = byId.get(jobId);
    const req = job.requests[stepIdx];
    const cost = accountTokens(req, profileId);

    let t = Math.max(readyMs, prevAdmit);
    while (true) {
      let cand = earliestSlidingAdmit(tokDq, tokState, t, cost, windowMs, quotaTpm);
      const rc = earliestSlidingAdmit(rpmDq, rpmState, cand, 1, windowMs, rpmLimit);
      if (rc > cand) cand = rc;
      if (cand === t) break;
      t = cand;
    }
    const admit = t;
    // Evict & push token + rpm
    earliestSlidingAdmit(tokDq, tokState, admit, 0, windowMs, quotaTpm);
    tokDq.push([admit, cost]);
    tokState.running += cost;
    earliestSlidingAdmit(rpmDq, rpmState, admit, 0, windowMs, rpmLimit);
    rpmDq.push([admit, 1]);
    rpmState.running += 1;

    prevAdmit = admit;
    const reqFinish = admit + (req.model_latency_ms ?? 0);
    if (stepIdx + 1 < job.requests.length) {
      readyHeap.push([reqFinish + (job.requests[stepIdx + 1].pre_compute_ms ?? 0), jobId, stepIdx + 1, wIdx]);
    } else {
      const jf = reqFinish + (job.post_compute_ms ?? 0);
      finishes[jobId] = jf;
      freeWorkers.push([jf, wIdx]);
    }
  }
  const feasible = sorted.every((j) => finishes[j.job_id] <= j.deadline_ms);
  return { feasible, job_finishes: finishes };
}
