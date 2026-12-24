import React, { useMemo, useRef, useState } from "react";
import { AlertTriangle, Play, Sliders } from "lucide-react";
import { apiFetch } from "../api/client.js";
import { ConfidenceBadge, ErrorBanner, KpiCard, StatusBadge } from "../components/Badges.jsx";
import { SafeRangeBar } from "../components/SafeRangeBar.jsx";
import { simulateDynamicMultiRequestJS, solveModeAJS } from "../utils/clientSim.js";

const SAMPLE_INLINE_JOBS = [
  { job_id: "demo_1", agent_id: "ag_1", arrival_ms: 0, deadline_ms: 30000, requests: [{ request_id: "r1", pre_compute_ms: 0, model_latency_ms: 4000, input_tokens: 900, estimated_input_tokens: 950, output_tokens: 200, max_output_tokens: 2048, cached_tokens: 100, best_of: 1, model: "gpt-4o" }] },
  { job_id: "demo_2", agent_id: "ag_2", arrival_ms: 500, deadline_ms: 30000, requests: [{ request_id: "r2", pre_compute_ms: 0, model_latency_ms: 5000, input_tokens: 1200, estimated_input_tokens: 1250, output_tokens: 250, max_output_tokens: 2048, cached_tokens: 200, best_of: 1, model: "gpt-4o" }] },
  { job_id: "demo_3", agent_id: "ag_3", arrival_ms: 1000, deadline_ms: 30000, requests: [{ request_id: "r3", pre_compute_ms: 0, model_latency_ms: 6000, input_tokens: 1000, estimated_input_tokens: 1050, output_tokens: 300, max_output_tokens: 4096, cached_tokens: 0, best_of: 1, model: "gpt-4o" }] },
  { job_id: "demo_4", agent_id: "ag_4", arrival_ms: 1500, deadline_ms: 30000, requests: [{ request_id: "r4", pre_compute_ms: 0, model_latency_ms: 7000, input_tokens: 800, estimated_input_tokens: 840, output_tokens: 150, max_output_tokens: 2048, cached_tokens: 0, best_of: 1, model: "gpt-4o" }] },
  { job_id: "demo_5", agent_id: "ag_5", arrival_ms: 2000, deadline_ms: 30000, requests: [{ request_id: "r5", pre_compute_ms: 0, model_latency_ms: 5500, input_tokens: 1400, estimated_input_tokens: 1460, output_tokens: 220, max_output_tokens: 2048, cached_tokens: 300, best_of: 1, model: "gpt-4o" }] },
  { job_id: "demo_6", agent_id: "ag_6", arrival_ms: 2500, deadline_ms: 30000, requests: [{ request_id: "r6", pre_compute_ms: 0, model_latency_ms: 4500, input_tokens: 700, estimated_input_tokens: 740, output_tokens: 140, max_output_tokens: 1024, cached_tokens: 0, best_of: 1, model: "gpt-4o" }] },
];

export default function PlannerTab({
  profiles,
  ptuModels,
  traces,
  selectedTraceId,
  onSelectTrace,
  lastPlan,
  onPlanComplete,
  dbConnected,
}) {
  const [profileId, setProfileId] = useState("openai_preflight");
  const [model, setModel] = useState("gpt-4o");
  const [quotaTpm, setQuotaTpm] = useState(12000);
  const [fixedRpm, setFixedRpm] = useState(60);
  const [limiter, setLimiter] = useState("sliding_window_strict_fifo");
  const [alphaRatio, setAlphaRatio] = useState("1/1");
  const [usdSandbox, setUsdSandbox] = useState(15);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [timingInfo, setTimingInfo] = useState("");

  // What-if sliders (instant client-side mirror for <=1,000 events)
  const [whatIfMaxOut, setWhatIfMaxOut] = useState(2048);
  const [whatIfQuota, setWhatIfQuota] = useState(12000);
  const [ptuResult, setPtuResult] = useState(null);
  const abortRef = useRef(null);

  const admissionProfiles = useMemo(
    () => profiles.filter((p) => p.role !== "ptu_estimator"),
    [profiles]
  );
  const selectedProfile = admissionProfiles.find((p) => p.profile_id === profileId);

  const runPlan = async () => {
    setError("");
    setLoading(true);
    const [alpha_num, alpha_den] = alphaRatio.split("/").map(Number);
    const payload = {
      provider_profile: profileId,
      model,
      quota_tpm: Number(quotaTpm),
      fixed_rpm: selectedProfile?.rpm_coupled_to_tpm ? null : Number(fixedRpm),
      limiter,
      alpha_num,
      alpha_den,
      usd_per_sandbox_month: Number(usdSandbox),
      persist_run: dbConnected && Boolean(selectedTraceId),
      include_schedules: true,
    };
    if (dbConnected && selectedTraceId) payload.trace_id = selectedTraceId;
    else payload.inline_jobs = SAMPLE_INLINE_JOBS;

    try {
      const { data, clientMs, serverTiming } = await apiFetch("/api/plan", { method: "POST", body: payload });
      onPlanComplete(data);
      setWhatIfQuota(Number(quotaTpm));
      setTimingInfo(`client ${clientMs} ms${serverTiming ? ` · ${serverTiming}` : ""}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const runPtuEstimator = async () => {
    setError("");
    try {
      const body = { model, headroom_multiplier: 1.2 };
      if (dbConnected && selectedTraceId) body.trace_id = selectedTraceId;
      else body.inline_jobs = SAMPLE_INLINE_JOBS;
      const { data } = await apiFetch("/api/ptu-estimate", { method: "POST", body });
      setPtuResult(data);
    } catch (err) {
      setError(err.message);
    }
  };

  const instantWhatIf = useMemo(() => {
    const jobs = lastPlan?.what_if_jobs;
    if (!jobs || jobs.length === 0 || lastPlan?.provider?.role === "ptu_estimator") return null;
    try {
      const patched = jobs.map((j) => ({
        ...j,
        requests: j.requests.map((r) => ({ ...r, max_output_tokens: Number(whatIfMaxOut) })),
      }));
      const modeA = solveModeAJS(patched);
      const rpm = selectedProfile?.rpm_coupled_to_tpm ? 100000 : Number(fixedRpm);
      const sim = simulateDynamicMultiRequestJS(
        patched,
        Math.max(1, modeA.c_min_aes || 1),
        lastPlan.provider.profile_id,
        Math.max(1, Number(whatIfQuota)),
        rpm,
        60000
      );
      return { c_min: modeA.c_min_aes, feasible: sim.feasible };
    } catch {
      return null;
    }
  }, [lastPlan, whatIfMaxOut, whatIfQuota, fixedRpm, selectedProfile]);

  const handleServerWhatIf = async () => {
    if (!dbConnected || !selectedTraceId) return;
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const { data } = await apiFetch("/api/what-if", {
        method: "POST",
        signal: ctrl.signal,
        body: {
          trace_id: selectedTraceId,
          provider_profile: profileId,
          model,
          quota_tpm: Number(whatIfQuota),
          fixed_rpm: selectedProfile?.rpm_coupled_to_tpm ? null : Number(fixedRpm),
          max_output_tokens_override: Number(whatIfMaxOut),
          limiter,
        },
      });
      onPlanComplete(data);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Safe Range Planner</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Unified <code>Job → [JobRequest]</code> trace replay · Common unit: <strong>AES</strong> (default 1 AES = 1 sandbox worker)
          </p>
        </div>
        {lastPlan && <StatusBadge status={lastPlan.status} />}
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {/* Configuration panel */}
      <div className="card p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">Workload Trace</span>
            <select
              value={selectedTraceId}
              onChange={(e) => onSelectTrace(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm"
            >
              {!dbConnected && <option value="">Built-in 6-Job Demo Trace (DB offline)</option>}
              {traces.map((t) => (
                <option key={t.trace_id} value={t.trace_id}>
                  {t.name} ({t.request_count} reqs)
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">Provider Profile (versioned)</span>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm"
            >
              {admissionProfiles.map((p) => (
                <option key={p.profile_id} value={p.profile_id}>
                  {p.display_name} ({p.version})
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">Model (RPM/PTU config)</span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm"
            >
              {(ptuModels.length ? ptuModels : [{ model: "gpt-4o" }, { model: "gpt-4o-mini" }, { model: "o3-mini" }]).map((m) => (
                <option key={m.model} value={m.model}>{m.model}</option>
              ))}
            </select>
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">Quota Limiter (Mode C)</span>
            <select
              value={limiter}
              onChange={(e) => setLimiter(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm"
            >
              <option value="sliding_window_strict_fifo">Strict-FIFO Sliding Window (C1)</option>
              <option value="token_bucket">Exact-Int Token Bucket (C2)</option>
            </select>
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">60s Quota TPM</span>
            <input
              type="number"
              min="1"
              value={quotaTpm}
              onChange={(e) => setQuotaTpm(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm tabular-nums"
            />
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">
              {selectedProfile?.rpm_coupled_to_tpm ? "RPM (Derived from TPM)" : "Fixed RPM (60s)"}
            </span>
            <input
              type="number"
              min="1"
              disabled={selectedProfile?.rpm_coupled_to_tpm}
              value={selectedProfile?.rpm_coupled_to_tpm ? "" : fixedRpm}
              placeholder={selectedProfile?.rpm_coupled_to_tpm ? "Auto-derived per probe" : ""}
              onChange={(e) => setFixedRpm(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm tabular-nums disabled:opacity-60"
            />
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">Token-Bucket Burst Ratio (α)</span>
            <select
              value={alphaRatio}
              disabled={limiter !== "token_bucket"}
              onChange={(e) => setAlphaRatio(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm disabled:opacity-60"
            >
              <option value="1/1">1 / 1 (full 60s burst)</option>
              <option value="1/2">1 / 2 (30s burst)</option>
              <option value="1/4">1 / 4 (15s burst)</option>
            </select>
          </label>

          <label className="text-xs font-medium space-y-1">
            <span className="text-[var(--text-secondary)]">Sandbox Cost ($/mo each)</span>
            <input
              type="number"
              min="0"
              value={usdSandbox}
              onChange={(e) => setUsdSandbox(e.target.value)}
              className="w-full rounded-lg surface-subtle px-3 py-2 text-sm tabular-nums"
            />
          </label>
        </div>

        {selectedProfile && (
          <div className="rounded-xl surface-subtle px-3.5 py-2.5 text-xs flex flex-wrap items-center gap-2">
            <ConfidenceBadge confidence={selectedProfile.confidence} />
            <code className="font-mono font-semibold">{selectedProfile.formula_label}</code>
            <span className="text-[var(--text-secondary)]">· {selectedProfile.notes}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={runPlan}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold disabled:opacity-60"
          >
            <Play size={15} />
            {loading ? "Solving…" : "Compute Safe Range"}
          </button>
          <button
            type="button"
            onClick={runPtuEstimator}
            className="inline-flex items-center gap-2 rounded-xl surface-subtle hover:opacity-85 px-4 py-2 text-sm font-medium"
          >
            Run Separate Azure PTU Estimator
          </button>
          {timingInfo && <span className="text-xs text-[var(--text-secondary)] tabular-nums">{timingInfo}</span>}
        </div>
      </div>

      {/* Results */}
      {lastPlan && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="C_min (Mode A · FIFO)"
              value={lastPlan.c_min_aes ?? "INFEASIBLE"}
              sub={lastPlan.mode_a?.naive_underestimates ? `Naive ceil(sum/T)=${lastPlan.mode_a.naive_lower_bound_aes} underestimates!` : "Identical independent workers"}
              tone={lastPlan.c_min_aes === null ? "red" : "blue"}
            />
            <KpiCard
              label="C_max (Mode B Envelope)"
              value={lastPlan.c_max_aes ?? "–"}
              sub="Unshifted sliding-window ceiling"
              tone="amber"
            />
            <KpiCard
              label="Recommended (Joint)"
              value={lastPlan.recommended_aes ?? "–"}
              sub={lastPlan.cost_summary ? `Saves ${lastPlan.cost_summary.sandboxes_saved_vs_peak} sandboxes vs peak` : ""}
              tone={lastPlan.status === "JOINTLY_VALID" ? "green" : lastPlan.status === "JOINTLY_VALID_SUBRANGE" ? "amber" : "red"}
            />
            <KpiCard
              label="Pre-flight vs Actual"
              value={`${lastPlan.accounting_gap?.preflight_vs_actual_pct >= 0 ? "+" : ""}${lastPlan.accounting_gap?.preflight_vs_actual_pct ?? 0}%`}
              sub={`${(lastPlan.accounting_gap?.provider_accounted_total ?? 0).toLocaleString()} vs ${(lastPlan.accounting_gap?.actual_tokens_total ?? 0).toLocaleString()} tok`}
            />
          </div>

          <div className="card p-5 space-y-4">
            <h2 className="font-semibold text-sm">Safe Operating Range &amp; Mandatory Final Joint Replay</h2>
            <SafeRangeBar
              cMin={lastPlan.c_min_aes}
              cMax={lastPlan.c_max_aes}
              recommended={lastPlan.recommended_aes}
              totalJobs={lastPlan.job_count}
            />
            {lastPlan.joint_replay?.note && (
              <div className="rounded-lg surface-subtle px-3 py-2 text-xs text-[var(--text-secondary)]">
                {lastPlan.joint_replay.note}
              </div>
            )}
            {lastPlan.reason && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle size={14} /> {lastPlan.reason}
              </div>
            )}
          </div>

          {lastPlan.gap_analysis && (
            <div className="card p-5 space-y-3 border-amber-500/40">
              <h2 className="font-semibold text-sm">Split Gap-Closing Quotas (Honest Separation)</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="rounded-xl surface-subtle p-4 space-y-1">
                  <div className="text-xs font-semibold uppercase text-[var(--text-secondary)]">
                    Q_min_envelope (Closed-Form Mode B Inverse)
                  </div>
                  <div className="text-xl font-bold tabular-nums">
                    {lastPlan.gap_analysis.q_min_envelope?.q_min_envelope_tpm?.toLocaleString() ?? "RPM-Blocked"} TPM
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {lastPlan.gap_analysis.q_min_envelope?.label}
                  </div>
                </div>
                <div className="rounded-xl surface-subtle p-4 space-y-1">
                  <div className="text-xs font-semibold uppercase text-[var(--text-secondary)]">
                    Q_min_paced (Mode C · {lastPlan.gap_analysis.q_min_paced_status})
                  </div>
                  <div className="text-xl font-bold tabular-nums">
                    {lastPlan.gap_analysis.q_min_paced_tpm?.toLocaleString() ?? "INFEASIBLE"} TPM
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {lastPlan.gap_analysis.q_min_paced_label || lastPlan.mode_c?.reason}
                  </div>
                </div>
              </div>
              {lastPlan.mode_c?.non_monotonic_warning && (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  {lastPlan.mode_c.non_monotonic_warning}
                </div>
              )}
            </div>
          )}

          {/* Instant Client-Side What-If Sliders */}
          {lastPlan.what_if_jobs && (
            <div className="card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-sm flex items-center gap-2">
                  <Sliders size={15} /> Instant What-If Sandbox (clientSim.js — golden-vector verified)
                </h2>
                {dbConnected && selectedTraceId && (
                  <button type="button" onClick={handleServerWhatIf} className="text-xs font-semibold text-blue-600 dark:text-blue-400 underline">
                    Sync with Python API
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>max_output_tokens override</span>
                    <strong className="tabular-nums">{whatIfMaxOut}</strong>
                  </div>
                  <input type="range" min="128" max="8192" step="128" value={whatIfMaxOut} onChange={(e) => setWhatIfMaxOut(e.target.value)} className="w-full" />
                </label>
                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>Quota TPM</span>
                    <strong className="tabular-nums">{Number(whatIfQuota).toLocaleString()}</strong>
                  </div>
                  <input type="range" min="1000" max="100000" step="1000" value={whatIfQuota} onChange={(e) => setWhatIfQuota(e.target.value)} className="w-full" />
                </label>
                <div className="rounded-xl surface-subtle p-3 text-xs">
                  {instantWhatIf ? (
                    <div className="flex items-center justify-between">
                      <span>C_min = <strong>{instantWhatIf.c_min ?? "INF"}</strong> AES</span>
                      <span className={`font-bold ${instantWhatIf.feasible ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                        {instantWhatIf.feasible ? "PASSES JOINT REPLAY" : "MISSES DEADLINE"}
                      </span>
                    </div>
                  ) : (
                    <span>Run a plan to enable live What-If.</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Separate PTU Estimator Panel */}
      {ptuResult && (
        <div className="card p-5 space-y-2 border-blue-500/35">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-semibold text-sm">
              Separate Azure PTU Capacity Estimator (<code>model_specific_ptu_estimator</code>)
            </h2>
            <ConfidenceBadge confidence={ptuResult.confidence} />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{ptuResult.disclaimer}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1 text-xs">
            <div className="surface-subtle rounded-lg p-3">Model: <strong>{ptuResult.model}</strong> ({ptuResult.version})</div>
            <div className="surface-subtle rounded-lg p-3">Recommended PTUs: <strong className="text-blue-600 dark:text-blue-400">{ptuResult.recommended_ptu}</strong></div>
            <div className="surface-subtle rounded-lg p-3">Normalized/min: <strong>{ptuResult.normalized_tokens_per_min}</strong></div>
            <div className="surface-subtle rounded-lg p-3">Est. Monthly: <strong>${ptuResult.estimated_monthly_usd.toLocaleString()}</strong></div>
          </div>
        </div>
      )}
    </div>
  );
}
