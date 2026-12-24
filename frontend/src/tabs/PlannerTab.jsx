import React, { useMemo, useRef, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Clock, Cpu, Layers, Play, ShieldCheck, Sliders, Sparkles, XCircle, Zap } from "lucide-react";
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

function RadialHealthRing({ status }) {
  const isOk = status === "JOINTLY_VALID";
  const isWarn = status === "JOINTLY_VALID_SUBRANGE";
  const stroke = !status ? "#6366f1" : isOk ? "#10b981" : isWarn ? "#f59e0b" : "#f43f5e";
  const pct = !status ? 0.5 : isOk ? 0.96 : isWarn ? 0.68 : 0.34;
  const r = 46;
  const circ = 2 * Math.PI * r;
  return (
    <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
      <svg className="w-full h-full -rotate-90" viewBox="0 0 112 112">
        <defs>
          <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="100%" stopColor={stroke} />
          </linearGradient>
        </defs>
        <circle cx="56" cy="56" r={r} fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="9" />
        <circle
          cx="56"
          cy="56"
          r={r}
          fill="none"
          stroke="url(#ringGrad)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {isOk ? (
          <ShieldCheck size={28} className="text-emerald-400" />
        ) : isWarn ? (
          <AlertTriangle size={26} className="text-amber-400" />
        ) : !status ? (
          <Zap size={26} className="text-cyan-400" />
        ) : (
          <XCircle size={28} className="text-rose-400" />
        )}
        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mt-1">
          {!status ? "READY" : isOk ? "PASS" : isWarn ? "SUBRANGE" : "ALERT"}
        </span>
      </div>
    </div>
  );
}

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
  const [sourceMode, setSourceMode] = useState(dbConnected ? "mongo" : "inline");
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
  const [whatIfMaxOut, setWhatIfMaxOut] = useState(2048);
  const [whatIfQuota, setWhatIfQuota] = useState(12000);
  const [ptuResult, setPtuResult] = useState(null);
  const abortRef = useRef(null);

  const admissionProfiles = useMemo(
    () => profiles.filter((p) => p.role !== "ptu_estimator"),
    [profiles]
  );
  const selectedProfile = admissionProfiles.find((p) => p.profile_id === profileId);

  const runPlan = async (overrideQuota) => {
    setError("");
    setLoading(true);
    const activeQ = overrideQuota !== undefined ? Number(overrideQuota) : Number(quotaTpm);
    const [alpha_num, alpha_den] = alphaRatio.split("/").map(Number);
    const useMongo = sourceMode === "mongo" && dbConnected && Boolean(selectedTraceId);
    const payload = {
      provider_profile: profileId,
      model,
      quota_tpm: activeQ,
      fixed_rpm: selectedProfile?.rpm_coupled_to_tpm ? null : Number(fixedRpm),
      limiter,
      alpha_num,
      alpha_den,
      usd_per_sandbox_month: Number(usdSandbox),
      persist_run: useMongo,
      include_schedules: true,
    };
    if (useMongo) payload.trace_id = selectedTraceId;
    else payload.inline_jobs = SAMPLE_INLINE_JOBS;

    try {
      const { data, clientMs, serverTiming } = await apiFetch("/api/plan", { method: "POST", body: payload });
      onPlanComplete(data);
      setWhatIfQuota(activeQ);
      if (overrideQuota !== undefined) setQuotaTpm(activeQ);
      setTimingInfo(`${clientMs} ms${serverTiming ? ` · ${serverTiming}` : ""}`);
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
      if (sourceMode === "mongo" && dbConnected && selectedTraceId) body.trace_id = selectedTraceId;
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
    if (!dbConnected || !selectedTraceId) {
      runPlan(whatIfQuota);
      return;
    }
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

  // Image 1-style gradient Quota & Token Pipeline stages (100% real metrics!)
  const pipelineStages = lastPlan
    ? [
        { label: "Actual Usage", value: lastPlan.accounting_gap?.actual_tokens_total ?? 0, cls: "pipeline-bar-emerald" },
        { label: "Configured Q", value: lastPlan.quota_tpm_60s ?? 0, cls: "pipeline-bar" },
        { label: "Pre-flight", value: lastPlan.accounting_gap?.provider_accounted_total ?? 0, cls: "pipeline-bar" },
        { label: "Paced Q_min", value: lastPlan.gap_analysis?.q_min_paced_tpm ?? lastPlan.quota_tpm_60s ?? 0, cls: "pipeline-bar-amber" },
        { label: "Envelope Q*", value: lastPlan.gap_analysis?.q_min_envelope?.q_min_envelope_tpm ?? lastPlan.mode_b?.binding_at_c_max?.tokens_60s ?? 0, cls: "pipeline-bar" },
      ]
    : [
        { label: "Actual Usage", value: 0, cls: "pipeline-bar-emerald" },
        { label: "Configured Q", value: Number(quotaTpm), cls: "pipeline-bar" },
        { label: "Pre-flight", value: 0, cls: "pipeline-bar" },
        { label: "Paced Q_min", value: 0, cls: "pipeline-bar-amber" },
        { label: "Envelope Q*", value: 0, cls: "pipeline-bar" },
      ];
  const maxPipe = Math.max(1, ...pipelineStages.map((s) => s.value));
  const suggestedQuota = lastPlan?.gap_analysis?.q_min_paced_tpm;

  const healthChecks = [
    { label: "Mode A · FIFO Heap", ok: lastPlan ? lastPlan.c_min_aes !== null : null },
    { label: "Mode B · Unshifted Ceil", ok: lastPlan ? lastPlan.c_max_aes > 0 : null },
    { label: "Joint Combined Replay", ok: lastPlan ? lastPlan.status === "JOINTLY_VALID" : null },
    { label: "Strict-FIFO Gate (C1/C2)", ok: lastPlan ? !lastPlan.mode_c?.non_monotonic_warning : null },
    { label: "Provider Version Locked", ok: true },
  ];

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {/* Top Row: 4 Slim Image-1 KPI Cards with Inline Sparklines */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          label="Min Concurrency (Mode A)"
          value={lastPlan ? (lastPlan.c_min_aes ?? "INF") : "–"}
          badge="FIFO Heap"
          sub={lastPlan?.mode_a?.naive_underestimates ? `ceil/T=${lastPlan.mode_a.naive_lower_bound_aes} under` : "1 AES = 1 worker"}
          tone={lastPlan?.c_min_aes === null ? "red" : "blue"}
          icon={Cpu}
          spark={lastPlan ? [1, 2, 1, lastPlan.c_min_aes || 1, lastPlan.c_min_aes || 1, lastPlan.recommended_aes || 1] : [1, 2, 1, 3, 2, 3]}
        />
        <KpiCard
          label="Safe Ceiling (Mode B)"
          value={lastPlan ? (lastPlan.c_max_aes ?? "–") : "–"}
          badge="O(W) Probes"
          sub="Unshifted 60s envelope"
          tone="cyan"
          icon={Layers}
          spark={lastPlan ? [2, 3, 5, 4, lastPlan.c_max_aes || 1, lastPlan.c_max_aes || 1] : [2, 4, 3, 5, 4, 5]}
        />
        <KpiCard
          label="Recommended (Joint)"
          value={lastPlan ? (lastPlan.recommended_aes ?? "–") : "–"}
          badge={lastPlan ? (lastPlan.status === "JOINTLY_VALID" ? "PASS" : "CHECK") : "Ready"}
          sub={lastPlan?.cost_summary ? `Saves $${lastPlan.cost_summary.monthly_usd_saved_sandboxes}/mo vs peak` : "Worker-held pacing"}
          tone={!lastPlan ? "green" : lastPlan.status === "JOINTLY_VALID" ? "green" : "red"}
          icon={Activity}
          spark={lastPlan ? [3, 4, 2, 5, 3, lastPlan.recommended_aes || 1] : [3, 2, 4, 3, 5, 4]}
        />
        <KpiCard
          label="Pre-flight Inflation"
          value={lastPlan ? `${lastPlan.accounting_gap?.preflight_vs_actual_pct >= 0 ? "+" : ""}${lastPlan.accounting_gap?.preflight_vs_actual_pct ?? 0}%` : "–"}
          badge={timingInfo ? timingInfo.split("·")[0].trim() : "O(log R)"}
          sub={lastPlan ? `${(lastPlan.accounting_gap?.provider_accounted_total ?? 0).toLocaleString()} reserved` : "vs actual usage"}
          tone="violet"
          icon={Clock}
          spark={[18, 42, 31, 64, 52, Math.min(100, Math.abs(lastPlan?.accounting_gap?.preflight_vs_actual_pct ?? 35))]}
        />
      </div>

      {/* Middle Hero Stage (Image 1 Opportunity Pipeline + System Health Radial Ring!) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Gradient Pipeline Bar Chart */}
        <div className="card p-5 lg:col-span-8 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold tracking-tight">Quota &amp; Token Pipeline</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Actual usage vs. configured TPM, pre-flight reservation, paced <code>Q_min</code> &amp; Mode B envelope
              </p>
            </div>
            {lastPlan && <StatusBadge status={lastPlan.status} />}
          </div>

          <div className="grid grid-cols-5 gap-3 md:gap-5 items-end pt-4 pb-1 px-2 border-t border-[var(--border-color)]/60">
            {pipelineStages.map((stage) => {
              const hPct = Math.max(12, Math.round((stage.value / maxPipe) * 100));
              return (
                <div key={stage.label} className="flex flex-col items-center gap-2">
                  <div className="text-[11px] font-mono font-bold tabular-nums text-[var(--text-primary)]">
                    {stage.value > 0 ? stage.value.toLocaleString() : "–"}
                  </div>
                  <div className="w-full max-w-[68px] h-40 rounded-xl bg-slate-500/8 flex items-end p-1 overflow-hidden">
                    <div
                      className={`w-full rounded-lg transition-all duration-500 ${stage.cls}`}
                      style={{ height: `${hPct}%` }}
                    />
                  </div>
                  <div className="text-[10px] font-semibold text-center text-[var(--text-secondary)] leading-tight">
                    {stage.label}
                  </div>
                </div>
              );
            })}
          </div>

          {lastPlan && (
            <div className="pt-2 border-t border-[var(--border-color)]/60">
              <SafeRangeBar
                cMin={lastPlan.c_min_aes}
                cMax={lastPlan.c_max_aes}
                recommended={lastPlan.recommended_aes}
                totalJobs={lastPlan.job_count}
              />
            </div>
          )}
        </div>

        {/* Radial Ring System Health Panel (Image 1 right column!) */}
        <div className="card p-5 lg:col-span-4 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-tight">System Verification</h2>
            <span className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
              {lastPlan ? `${lastPlan.job_count} jobs` : "Idle"}
            </span>
          </div>

          <RadialHealthRing status={lastPlan?.status} />

          <ul className="space-y-2 text-xs">
            {healthChecks.map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      item.ok === true ? "bg-emerald-400" : item.ok === false ? "bg-rose-400" : "bg-slate-500"
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.ok === true ? (
                  <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                ) : item.ok === false ? (
                  <AlertTriangle size={14} className="text-rose-400 shrink-0" />
                ) : (
                  <span className="w-2.5 h-2.5 rounded-full border border-slate-500/50" />
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* ThresholdFit-style Full-Width Input Card with Segmented Toggle */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold tracking-tight">Agent Workload Input</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Unified <code>Job → [JobRequest]</code> · common unit <strong>AES</strong> (default 1 AES = 1 sandbox)
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl surface-subtle text-xs font-semibold">
            <button
              type="button"
              onClick={() => setSourceMode("mongo")}
              className={`px-3 py-1.5 rounded-lg transition ${sourceMode === "mongo" ? "tf-gradient text-white" : "text-[var(--text-secondary)]"}`}
            >
              Mongo Trace
            </button>
            <button
              type="button"
              onClick={() => setSourceMode("inline")}
              className={`px-3 py-1.5 rounded-lg transition ${sourceMode === "inline" ? "tf-gradient text-white" : "text-[var(--text-secondary)]"}`}
            >
              Inline Demo
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
          <label className="block space-y-1 md:col-span-2">
            <span className="font-semibold text-[var(--text-secondary)]">Workload Trace</span>
            <select
              value={selectedTraceId}
              disabled={sourceMode === "inline" || !dbConnected}
              onChange={(e) => onSelectTrace(e.target.value)}
              className="w-full tf-input px-3 py-2 text-sm disabled:opacity-60"
            >
              {(sourceMode === "inline" || !dbConnected) && <option value="">Built-in 6-Job Demo Trace (Inline)</option>}
              {traces.map((t) => (
                <option key={t.trace_id} value={t.trace_id}>{t.name} ({t.request_count} reqs)</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 md:col-span-2">
            <span className="font-semibold text-[var(--text-secondary)]">Versioned Provider Profile</span>
            <select value={profileId} onChange={(e) => setProfileId(e.target.value)} className="w-full tf-input px-3 py-2 text-sm">
              {admissionProfiles.map((p) => (
                <option key={p.profile_id} value={p.profile_id}>{p.display_name} ({p.version})</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--text-secondary)]">Model</span>
            <select value={model} onChange={(e) => setModel(e.target.value)} className="w-full tf-input px-3 py-2 text-sm">
              {(ptuModels.length ? ptuModels : [{ model: "gpt-4o" }, { model: "gpt-4o-mini" }, { model: "o3-mini" }]).map((m) => (
                <option key={m.model} value={m.model}>{m.model}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--text-secondary)]">Quota Limiter (Mode C)</span>
            <select value={limiter} onChange={(e) => setLimiter(e.target.value)} className="w-full tf-input px-3 py-2 text-sm">
              <option value="sliding_window_strict_fifo">Strict-FIFO Sliding Window (C1)</option>
              <option value="token_bucket">Exact-Int Token Bucket (C2)</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--text-secondary)]">60s TPM Quota</span>
            <input type="number" min="1" value={quotaTpm} onChange={(e) => setQuotaTpm(e.target.value)} className="w-full tf-input px-3 py-2 text-sm font-mono tabular-nums" />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--text-secondary)]">
              {selectedProfile?.rpm_coupled_to_tpm ? "RPM (Derived)" : "Fixed RPM (60s)"}
            </span>
            <input
              type="number"
              min="1"
              disabled={selectedProfile?.rpm_coupled_to_tpm}
              value={selectedProfile?.rpm_coupled_to_tpm ? "" : fixedRpm}
              placeholder={selectedProfile?.rpm_coupled_to_tpm ? "Auto from TPM" : ""}
              onChange={(e) => setFixedRpm(e.target.value)}
              className="w-full tf-input px-3 py-2 text-sm font-mono tabular-nums disabled:opacity-60"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--text-secondary)]">Burst Ratio (α)</span>
            <select value={alphaRatio} disabled={limiter !== "token_bucket"} onChange={(e) => setAlphaRatio(e.target.value)} className="w-full tf-input px-3 py-2 text-sm disabled:opacity-60">
              <option value="1/1">1 / 1 (full 60s)</option>
              <option value="1/2">1 / 2 (30s)</option>
              <option value="1/4">1 / 4 (15s)</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--text-secondary)]">Sandbox Cost ($/mo)</span>
            <input type="number" min="0" value={usdSandbox} onChange={(e) => setUsdSandbox(e.target.value)} className="w-full tf-input px-3 py-2 text-sm font-mono tabular-nums" />
          </label>

          <div className="md:col-span-2 flex items-end">
            {selectedProfile && (
              <div className="w-full rounded-xl surface-subtle px-3 py-2 text-xs flex flex-wrap items-center gap-2">
                <ConfidenceBadge confidence={selectedProfile.confidence} />
                <code className="font-mono font-semibold text-cyan-600 dark:text-cyan-300">{selectedProfile.formula_label}</code>
              </div>
            )}
          </div>
        </div>

        {suggestedQuota && suggestedQuota > Number(quotaTpm) && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2 text-xs flex items-center justify-between gap-3">
            <span className="text-amber-800 dark:text-amber-200">
              Suggested paced quota to clear deadlines: <strong className="font-mono">{suggestedQuota.toLocaleString()} TPM</strong>
            </span>
            <button type="button" onClick={() => runPlan(suggestedQuota)} className="font-bold text-cyan-500 hover:underline shrink-0">
              Apply &amp; Re-run
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={() => runPlan()}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl tf-gradient glow-indigo text-white px-5 py-2.5 text-sm font-bold disabled:opacity-60 transition"
          >
            <Play size={15} fill="currentColor" />
            {loading ? "Solving…" : "Run AgentThrottleFit Optimization"}
          </button>
          <button
            type="button"
            onClick={runPtuEstimator}
            className="inline-flex items-center justify-center gap-2 rounded-xl surface-subtle hover:opacity-85 px-4 py-2.5 text-sm font-semibold"
          >
            <Sparkles size={15} className="text-cyan-400" /> Azure PTU Estimator
          </button>
        </div>
      </div>

      {/* Bottom Row: Instant What-If + Split Gap Quotas / Notes */}
      {lastPlan?.what_if_jobs && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Sliders size={15} className="text-cyan-400" /> Instant What-If Sandbox (clientSim.js)
            </h3>
            <button type="button" onClick={handleServerWhatIf} className="text-xs font-semibold text-indigo-400 hover:underline">
              Sync with Python API
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center text-xs">
            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">max_output_tokens</span>
                <strong className="font-mono tabular-nums">{whatIfMaxOut}</strong>
              </div>
              <input type="range" min="128" max="8192" step="128" value={whatIfMaxOut} onChange={(e) => setWhatIfMaxOut(e.target.value)} className="w-full accent-indigo-500" />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Quota TPM</span>
                <strong className="font-mono tabular-nums">{Number(whatIfQuota).toLocaleString()}</strong>
              </div>
              <input type="range" min="1000" max="100000" step="1000" value={whatIfQuota} onChange={(e) => setWhatIfQuota(e.target.value)} className="w-full accent-cyan-400" />
            </label>
            <div className={`rounded-xl px-4 py-2.5 flex items-center justify-between border font-semibold ${
              instantWhatIf?.feasible
                ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/12 border-rose-500/35 text-rose-700 dark:text-rose-300"
            }`}>
              <span>C_min = {instantWhatIf?.c_min ?? "INF"} AES</span>
              <span>{instantWhatIf?.feasible ? "PASSES" : "MISSES SLA"}</span>
            </div>
          </div>
        </div>
      )}

      {ptuResult && (
        <div className="card p-5 space-y-2 border-cyan-500/40">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold">Separate Azure PTU Capacity Estimator (<code>model_specific_ptu_estimator</code>)</h3>
            <ConfidenceBadge confidence={ptuResult.confidence} />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{ptuResult.disclaimer}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
            <div className="surface-subtle rounded-xl p-3">Model: <strong>{ptuResult.model}</strong></div>
            <div className="surface-subtle rounded-xl p-3">PTUs: <strong className="text-cyan-400">{ptuResult.recommended_ptu}</strong></div>
            <div className="surface-subtle rounded-xl p-3">Norm/min: <strong>{ptuResult.normalized_tokens_per_min}</strong></div>
            <div className="surface-subtle rounded-xl p-3">Est./mo: <strong>${ptuResult.estimated_monthly_usd.toLocaleString()}</strong></div>
          </div>
        </div>
      )}
    </div>
  );
}
