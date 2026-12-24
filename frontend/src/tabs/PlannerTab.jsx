import React, { useMemo, useRef, useState } from "react";
import { Activity, AlertTriangle, Clock, Cpu, Layers, Play, Sliders, Sparkles, Zap } from "lucide-react";
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, Tooltip } from "chart.js";
import { Bar } from "react-chartjs-2";
import { apiFetch } from "../api/client.js";
import { ConfidenceBadge, ErrorBanner, KpiCard, StatusBadge } from "../components/Badges.jsx";
import { SafeRangeBar } from "../components/SafeRangeBar.jsx";
import { simulateDynamicMultiRequestJS, solveModeAJS } from "../utils/clientSim.js";

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend);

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

  const suggestedQuota = lastPlan?.gap_analysis?.q_min_paced_tpm;
  const chartText = "#8392ab";
  const chartGrid = "rgba(148, 163, 184, 0.12)";

  const tokenChart = lastPlan && {
    labels: ["Actual Usage", "Provider Reserved"],
    datasets: [
      {
        label: "Tokens",
        data: [
          lastPlan.accounting_gap?.actual_tokens_total ?? 0,
          lastPlan.accounting_gap?.provider_accounted_total ?? 0,
        ],
        backgroundColor: ["#10b981", "#6366f1"],
        borderRadius: 8,
        barThickness: 28,
      },
    ],
  };

  const probeChart = lastPlan && {
    labels: [
      "Mode A (BS)",
      "Mode B (BS)",
      "Mode C (BS/Grid)",
      lastPlan.mode_c?.comparison ? "Mode C Linear*" : "Mode A Linear",
    ],
    datasets: [
      {
        label: "Feasibility Calls",
        data: [
          lastPlan.mode_a?.search?.feasible_calls ?? 0,
          lastPlan.mode_b?.search?.feasible_calls ?? 0,
          lastPlan.mode_c?.search?.feasible_calls ?? 0,
          lastPlan.mode_c?.comparison?.naive_calls ??
            lastPlan.mode_a?.comparison?.naive_calls ??
            lastPlan.mode_a?.c_min_aes ??
            0,
        ],
        backgroundColor: ["#4f46e5", "#7c3aed", "#06b6d4", "#f43f5e"],
        borderRadius: 8,
      },
    ],
  };

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {/* Exact ThresholdFit 2x2 Spacious KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <KpiCard
          label="Minimum Concurrency (Mode A)"
          value={lastPlan ? (lastPlan.c_min_aes ?? "INFEASIBLE") : "–"}
          sub={
            lastPlan
              ? lastPlan.mode_a?.naive_underestimates
                ? `Naive ceil/T=${lastPlan.mode_a.naive_lower_bound_aes} underestimates`
                : "Deterministic FIFO worker heap"
              : "Run optimization to calculate C_min"
          }
          badge="FIFO Heap"
          tone={lastPlan?.c_min_aes === null ? "red" : "blue"}
          icon={Cpu}
        />
        <KpiCard
          label="Safe Ceiling (Mode B)"
          value={lastPlan ? (lastPlan.c_max_aes ?? "–") : "–"}
          sub={lastPlan ? "Unshifted 60s TPM / RPM envelope" : "Conservative sliding-window bound"}
          badge="O(W) Probes"
          tone="green"
          icon={Zap}
        />
        <KpiCard
          label="Recommended AES (Joint Replay)"
          value={lastPlan ? (lastPlan.recommended_aes ?? "–") : "–"}
          sub={
            lastPlan?.cost_summary
              ? `Saves ${lastPlan.cost_summary.sandboxes_saved_vs_peak} sandboxes ($${lastPlan.cost_summary.monthly_usd_saved_sandboxes}/mo)`
              : "Validated under worker-held waits"
          }
          badge={lastPlan ? lastPlan.status.replaceAll("_", " ") : "AES Unit"}
          tone={
            !lastPlan
              ? "cyan"
              : lastPlan.status === "JOINTLY_VALID"
              ? "green"
              : lastPlan.status === "JOINTLY_VALID_SUBRANGE"
              ? "amber"
              : "red"
          }
          icon={Activity}
        />
        <KpiCard
          label="Pre-Flight vs. Actual Tokens"
          value={
            lastPlan
              ? `${lastPlan.accounting_gap?.preflight_vs_actual_pct >= 0 ? "+" : ""}${lastPlan.accounting_gap?.preflight_vs_actual_pct ?? 0}%`
              : "–"
          }
          sub={
            lastPlan
              ? `${(lastPlan.accounting_gap?.provider_accounted_total ?? 0).toLocaleString()} reserved vs ${(lastPlan.accounting_gap?.actual_tokens_total ?? 0).toLocaleString()} actual`
              : "Exposes max_output_tokens inflation"
          }
          badge={timingInfo ? timingInfo.split("·")[0].trim() : "O(log R)"}
          tone="amber"
          icon={Clock}
        />
      </div>

      {/* Exact ThresholdFit Full-Width Input Card with Segmented Toggle & Full-Width Gradient CTA */}
      <div className="card p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Agent Workload Optimization Input</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Unified <code>Job → [JobRequest]</code> model · common unit: <strong>AES</strong> (1 AES = 1 sandbox worker)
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

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="block space-y-1.5 md:col-span-2">
            <span className="font-semibold text-[var(--text-secondary)]">Saved Workload Trace</span>
            <select
              value={selectedTraceId}
              disabled={sourceMode === "inline" || !dbConnected}
              onChange={(e) => onSelectTrace(e.target.value)}
              className="w-full tf-input px-3.5 py-2.5 text-sm disabled:opacity-60"
            >
              {(sourceMode === "inline" || !dbConnected) && (
                <option value="">Built-in 6-Job Demo Trace (Inline)</option>
              )}
              {traces.map((t) => (
                <option key={t.trace_id} value={t.trace_id}>
                  {t.name} ({t.request_count} reqs)
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5 md:col-span-2">
            <span className="font-semibold text-[var(--text-secondary)]">Versioned Provider Profile</span>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="w-full tf-input px-3.5 py-2.5 text-sm"
            >
              {admissionProfiles.map((p) => (
                <option key={p.profile_id} value={p.profile_id}>
                  {p.display_name} ({p.version})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="font-semibold text-[var(--text-secondary)]">Model (RPM/PTU)</span>
            <select value={model} onChange={(e) => setModel(e.target.value)} className="w-full tf-input px-3.5 py-2.5 text-sm">
              {(ptuModels.length ? ptuModels : [{ model: "gpt-4o" }, { model: "gpt-4o-mini" }, { model: "o3-mini" }]).map((m) => (
                <option key={m.model} value={m.model}>{m.model}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="font-semibold text-[var(--text-secondary)]">Quota Limiter (Mode C)</span>
            <select value={limiter} onChange={(e) => setLimiter(e.target.value)} className="w-full tf-input px-3.5 py-2.5 text-sm">
              <option value="sliding_window_strict_fifo">Strict-FIFO Sliding Window (C1)</option>
              <option value="token_bucket">Exact-Int Token Bucket (C2)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="font-semibold text-[var(--text-secondary)]">60s TPM Quota</span>
            <input type="number" min="1" value={quotaTpm} onChange={(e) => setQuotaTpm(e.target.value)} className="w-full tf-input px-3.5 py-2.5 text-sm tabular-nums" />
          </label>

          <label className="block space-y-1.5">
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
              className="w-full tf-input px-3.5 py-2.5 text-sm tabular-nums disabled:opacity-60"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="font-semibold text-[var(--text-secondary)]">Burst Ratio (α)</span>
            <select value={alphaRatio} disabled={limiter !== "token_bucket"} onChange={(e) => setAlphaRatio(e.target.value)} className="w-full tf-input px-3.5 py-2.5 text-sm disabled:opacity-60">
              <option value="1/1">1 / 1 (full 60s)</option>
              <option value="1/2">1 / 2 (30s)</option>
              <option value="1/4">1 / 4 (15s)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="font-semibold text-[var(--text-secondary)]">Sandbox Cost ($/mo each)</span>
            <input type="number" min="0" value={usdSandbox} onChange={(e) => setUsdSandbox(e.target.value)} className="w-full tf-input px-3.5 py-2.5 text-sm tabular-nums" />
          </label>

          <div className="md:col-span-2 flex items-end">
            {selectedProfile && (
              <div className="w-full rounded-xl surface-subtle px-3.5 py-2.5 text-xs flex flex-wrap items-center gap-2">
                <ConfidenceBadge confidence={selectedProfile.confidence} />
                <code className="font-mono font-semibold">{selectedProfile.formula_label}</code>
              </div>
            )}
          </div>
        </div>

        {suggestedQuota && suggestedQuota > Number(quotaTpm) && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 text-xs flex items-center justify-between gap-3">
            <span className="text-amber-800 dark:text-amber-200">
              Suggested minimum paced quota to close the gap: <strong className="font-mono">{suggestedQuota.toLocaleString()} TPM</strong>
            </span>
            <button type="button" onClick={() => runPlan(suggestedQuota)} className="font-bold text-indigo-500 hover:underline shrink-0">
              Apply &amp; Re-run
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={() => runPlan()}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl tf-gradient text-white px-5 py-3 text-sm font-bold shadow-lg shadow-indigo-900/30 disabled:opacity-60 transition"
          >
            <Play size={15} fill="currentColor" />
            {loading ? "Running AgentThrottleFit…" : "Run AgentThrottleFit Optimization"}
          </button>
          <button
            type="button"
            onClick={runPtuEstimator}
            className="inline-flex items-center justify-center gap-2 rounded-xl surface-subtle hover:opacity-85 px-4 py-3 text-sm font-semibold"
          >
            <Sparkles size={15} className="text-indigo-400" /> Azure PTU Estimator
          </button>
        </div>
      </div>

      {/* Results Sections */}
      {lastPlan && (
        <>
          <div className="card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">Safe Operating Range &amp; Joint Combined Replay</h2>
              <StatusBadge status={lastPlan.status} />
            </div>
            <SafeRangeBar
              cMin={lastPlan.c_min_aes}
              cMax={lastPlan.c_max_aes}
              recommended={lastPlan.recommended_aes}
              totalJobs={lastPlan.job_count}
            />
            {lastPlan.joint_replay?.note && (
              <div className="rounded-xl surface-subtle px-4 py-2.5 text-xs text-[var(--text-secondary)]">
                {lastPlan.joint_replay.note}
              </div>
            )}
            {lastPlan.reason && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0" /> {lastPlan.reason}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="card p-5 space-y-3">
              <h3 className="text-sm font-bold">Actual vs. Provider Reserved Tokens</h3>
              <div className="h-44">
                <Bar
                  data={tokenChart}
                  options={{
                    indexAxis: "y",
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                      x: { ticks: { color: chartText }, grid: { color: chartGrid } },
                      y: { ticks: { color: chartText }, grid: { display: false } },
                    },
                  }}
                />
              </div>
            </div>

            <div className="card p-5 space-y-3">
              <h3 className="text-sm font-bold">Feasibility Calls (A / B / C vs. Linear)</h3>
              <div className="h-44">
                <Bar
                  data={probeChart}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                      x: { ticks: { color: chartText, font: { size: 11 } }, grid: { display: false } },
                      y: { ticks: { color: chartText }, grid: { color: chartGrid } },
                    },
                  }}
                />
              </div>
            </div>
          </div>

          {lastPlan.gap_analysis && (
            <div className="card p-6 space-y-3 border-amber-500/40">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Layers size={16} className="text-amber-400" /> Split Gap-Closing Quotas
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="rounded-xl surface-subtle p-4 space-y-1">
                  <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                    Q_min_envelope (Closed-Form Mode B Inverse)
                  </div>
                  <div className="text-2xl font-bold tabular-nums">
                    {lastPlan.gap_analysis.q_min_envelope?.q_min_envelope_tpm?.toLocaleString() ?? "RPM-Blocked"} TPM
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {lastPlan.gap_analysis.q_min_envelope?.label}
                  </div>
                </div>
                <div className="rounded-xl surface-subtle p-4 space-y-1">
                  <div className="text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                    Q_min_paced (Mode C · {lastPlan.gap_analysis.q_min_paced_status})
                  </div>
                  <div className="text-2xl font-bold tabular-nums">
                    {lastPlan.gap_analysis.q_min_paced_tpm?.toLocaleString() ?? "INFEASIBLE"} TPM
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {lastPlan.gap_analysis.q_min_paced_label || lastPlan.mode_c?.reason}
                  </div>
                </div>
              </div>
            </div>
          )}

          {lastPlan.what_if_jobs && (
            <div className="card p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Sliders size={16} className="text-indigo-400" /> Instant What-If Sandbox
                </h3>
                <button type="button" onClick={handleServerWhatIf} className="text-xs font-semibold text-indigo-500 hover:underline">
                  Sync with Python API
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-center text-xs">
                <label className="space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">max_output_tokens override</span>
                    <strong className="tabular-nums font-mono">{whatIfMaxOut}</strong>
                  </div>
                  <input type="range" min="128" max="8192" step="128" value={whatIfMaxOut} onChange={(e) => setWhatIfMaxOut(e.target.value)} className="w-full accent-indigo-500" />
                </label>
                <label className="space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Quota TPM</span>
                    <strong className="tabular-nums font-mono">{Number(whatIfQuota).toLocaleString()}</strong>
                  </div>
                  <input type="range" min="1000" max="100000" step="1000" value={whatIfQuota} onChange={(e) => setWhatIfQuota(e.target.value)} className="w-full accent-indigo-500" />
                </label>
                <div className={`rounded-xl px-4 py-3 flex items-center justify-between border font-semibold ${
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
        </>
      )}

      {ptuResult && (
        <div className="card p-6 space-y-3 border-indigo-500/40">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-base font-bold">
              Separate Azure PTU Capacity Estimator (<code>model_specific_ptu_estimator</code>)
            </h3>
            <ConfidenceBadge confidence={ptuResult.confidence} />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{ptuResult.disclaimer}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
            <div className="surface-subtle rounded-xl p-3">Model: <strong>{ptuResult.model}</strong></div>
            <div className="surface-subtle rounded-xl p-3">PTUs: <strong className="text-indigo-400">{ptuResult.recommended_ptu}</strong></div>
            <div className="surface-subtle rounded-xl p-3">Norm/min: <strong>{ptuResult.normalized_tokens_per_min}</strong></div>
            <div className="surface-subtle rounded-xl p-3">Est./mo: <strong>${ptuResult.estimated_monthly_usd.toLocaleString()}</strong></div>
          </div>
        </div>
      )}
    </div>
  );
}
