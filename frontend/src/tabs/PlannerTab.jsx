import React, { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Cpu, Layers, Play, ShieldAlert, Sliders, Sparkles, Zap } from "lucide-react";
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
    const payload = {
      provider_profile: profileId,
      model,
      quota_tpm: activeQ,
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
  const chartText = "#8c9db8";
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
        backgroundColor: ["#10b981", "#f59e0b"],
        borderRadius: 6,
        barThickness: 26,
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
        backgroundColor: ["#3b82f6", "#8b5cf6", "#06b6d4", "#ef4444"],
        borderRadius: 6,
      },
    ],
  };

  return (
    <div className="flex flex-col xl:flex-row gap-4 items-start">
      {/* Zoyla-inspired Persistent Left Parameter Rail */}
      <aside className="rail-panel w-full xl:w-80 shrink-0 p-4 space-y-4 xl:sticky xl:top-16">
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
            Run Parameters
          </div>
          {selectedProfile && <ConfidenceBadge confidence={selectedProfile.confidence} />}
        </div>

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Workload Trace</span>
            <select
              value={selectedTraceId}
              onChange={(e) => onSelectTrace(e.target.value)}
              className="w-full rounded-lg surface-subtle px-2.5 py-2 text-xs"
            >
              {!dbConnected && <option value="">Built-in 6-Job Demo (DB offline)</option>}
              {traces.map((t) => (
                <option key={t.trace_id} value={t.trace_id}>
                  {t.name} ({t.request_count} reqs)
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Provider Profile</span>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="w-full rounded-lg surface-subtle px-2.5 py-2 text-xs"
            >
              {admissionProfiles.map((p) => (
                <option key={p.profile_id} value={p.profile_id}>
                  {p.display_name} ({p.version})
                </option>
              ))}
            </select>
          </label>

          {selectedProfile && (
            <div className="rounded-lg bg-blue-500/8 border border-blue-500/20 px-2.5 py-2 text-[11px] space-y-0.5">
              <code className="font-mono font-semibold text-blue-600 dark:text-blue-300 block break-words">
                {selectedProfile.formula_label}
              </code>
              <span className="text-[var(--text-secondary)] block leading-snug">{selectedProfile.notes}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Model</span>
              <select value={model} onChange={(e) => setModel(e.target.value)} className="w-full rounded-lg surface-subtle px-2 py-2 text-xs">
                {(ptuModels.length ? ptuModels : [{ model: "gpt-4o" }, { model: "gpt-4o-mini" }, { model: "o3-mini" }]).map((m) => (
                  <option key={m.model} value={m.model}>{m.model}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Burst <span className="normal-case">α</span>
              </span>
              <select value={alphaRatio} disabled={limiter !== "token_bucket"} onChange={(e) => setAlphaRatio(e.target.value)} className="w-full rounded-lg surface-subtle px-2 py-2 text-xs disabled:opacity-50">
                <option value="1/1">1 / 1</option>
                <option value="1/2">1 / 2</option>
                <option value="1/4">1 / 4</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Quota Limiter (Mode C)</span>
            <select value={limiter} onChange={(e) => setLimiter(e.target.value)} className="w-full rounded-lg surface-subtle px-2.5 py-2 text-xs">
              <option value="sliding_window_strict_fifo">Strict-FIFO Sliding Window (C1)</option>
              <option value="token_bucket">Exact-Int Token Bucket (C2)</option>
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">60s TPM Quota</span>
              <input type="number" min="1" value={quotaTpm} onChange={(e) => setQuotaTpm(e.target.value)} className="w-full rounded-lg surface-subtle px-2.5 py-2 text-xs font-mono tabular-nums" />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                {selectedProfile?.rpm_coupled_to_tpm ? "RPM (Auto)" : "Fixed RPM"}
              </span>
              <input
                type="number"
                min="1"
                disabled={selectedProfile?.rpm_coupled_to_tpm}
                value={selectedProfile?.rpm_coupled_to_tpm ? "" : fixedRpm}
                placeholder={selectedProfile?.rpm_coupled_to_tpm ? "Derived" : ""}
                onChange={(e) => setFixedRpm(e.target.value)}
                className="w-full rounded-lg surface-subtle px-2.5 py-2 text-xs font-mono tabular-nums disabled:opacity-50"
              />
            </label>
          </div>

          {suggestedQuota && suggestedQuota > Number(quotaTpm) && (
            <div className="flex items-center justify-between text-[11px] rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1.5">
              <span className="text-amber-700 dark:text-amber-300">
                Suggested: <strong className="font-mono">{suggestedQuota.toLocaleString()}</strong> TPM
              </span>
              <button
                type="button"
                onClick={() => runPlan(suggestedQuota)}
                className="font-bold text-blue-500 hover:underline"
              >
                Apply
              </button>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Sandbox Cost ($/mo each)</span>
            <input type="number" min="0" value={usdSandbox} onChange={(e) => setUsdSandbox(e.target.value)} className="w-full rounded-lg surface-subtle px-2.5 py-2 text-xs font-mono tabular-nums" />
          </label>
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={() => runPlan()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 text-xs font-bold tracking-wide uppercase shadow-lg shadow-blue-900/25 disabled:opacity-60 transition"
          >
            <Play size={14} fill="currentColor" />
            {loading ? "Solving…" : "Compute Safe Range"}
          </button>
          <button
            type="button"
            onClick={runPtuEstimator}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl surface-subtle hover:opacity-85 px-3 py-2 text-xs font-semibold"
          >
            <Sparkles size={13} className="text-blue-400" /> Azure PTU Estimator (Separate)
          </button>
        </div>

        {timingInfo && (
          <div className="text-[10px] font-mono text-[var(--text-secondary)] text-center pt-1">
            {timingInfo}
          </div>
        )}
      </aside>

      {/* Right Telemetry Canvas */}
      <div className="flex-1 min-w-0 w-full space-y-4">
        <ErrorBanner message={error} onDismiss={() => setError("")} />

        {/* Status banner strip (Zoyla ERR / 200 pill vibe) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h1 className="text-lg font-bold tracking-tight uppercase">Safe Range Overview</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Common unit: <strong>AES</strong> (1 AES = 1 sandbox worker) · Deterministic replay before launch
            </p>
          </div>
          {lastPlan && (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={lastPlan.status} />
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg surface-subtle text-[11px] font-mono">
                <CheckCircle2 size={12} className="text-emerald-500" />
                {lastPlan.job_count} jobs · {lastPlan.request_count} reqs
              </span>
            </div>
          )}
        </div>

        {!lastPlan ? (
          <div className="card grid-backdrop p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-500/15 text-blue-500 flex items-center justify-center mx-auto">
              <Zap size={24} />
            </div>
            <div className="text-base font-bold">Ready to replay your agent workload</div>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
              Pick a trace and provider semantics on the left rail, then hit <strong>Compute Safe Range</strong> to run Modes A, B, and the mandatory Joint Combined Replay.
            </p>
          </div>
        ) : (
          <>
            {/* 4 Guardian-style KPI cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <KpiCard
                label="C_min · FIFO"
                value={lastPlan.c_min_aes ?? "INF"}
                sub={lastPlan.mode_a?.naive_underestimates ? `Naive ceil/T=${lastPlan.mode_a.naive_lower_bound_aes} underestimates` : "FIFO worker heap"}
                tone={lastPlan.c_min_aes === null ? "red" : "blue"}
                icon={Cpu}
                barPct={lastPlan.c_min_aes ? (lastPlan.c_min_aes / Math.max(1, lastPlan.job_count)) * 100 : 100}
              />
              <KpiCard
                label="C_max · Ceil"
                value={lastPlan.c_max_aes ?? "–"}
                sub="Unshifted envelope"
                tone="amber"
                icon={Layers}
                barPct={lastPlan.c_max_aes ? (lastPlan.c_max_aes / Math.max(1, lastPlan.job_count)) * 100 : 20}
              />
              <KpiCard
                label="Recommended"
                value={lastPlan.recommended_aes ?? "–"}
                sub={lastPlan.cost_summary ? `Saves ${lastPlan.cost_summary.sandboxes_saved_vs_peak} ($${lastPlan.cost_summary.monthly_usd_saved_sandboxes}/mo)` : ""}
                tone={lastPlan.status === "JOINTLY_VALID" ? "green" : lastPlan.status === "JOINTLY_VALID_SUBRANGE" ? "amber" : "red"}
                icon={ShieldAlert}
                barPct={lastPlan.recommended_aes ? (lastPlan.recommended_aes / Math.max(1, lastPlan.job_count)) * 100 : 15}
              />
              <KpiCard
                label="Quota Bloat"
                value={`${lastPlan.accounting_gap?.preflight_vs_actual_pct >= 0 ? "+" : ""}${lastPlan.accounting_gap?.preflight_vs_actual_pct ?? 0}%`}
                sub={`${(lastPlan.accounting_gap?.provider_accounted_total ?? 0).toLocaleString()} vs ${(lastPlan.accounting_gap?.actual_tokens_total ?? 0).toLocaleString()} tok`}
                tone="violet"
                icon={Zap}
                barPct={Math.min(100, Math.abs(lastPlan.accounting_gap?.preflight_vs_actual_pct ?? 10))}
              />
            </div>

            {/* Zoyla 2x2 Telemetry Grid ABOVE the fold */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Tile 1: Safe Operating Range & Joint Replay */}
              <div className="card p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-1 h-4 rounded-full bg-emerald-500" />
                    <h2 className="text-xs font-bold uppercase tracking-wider">Safe Operating Range</h2>
                  </div>
                  <span className="text-[10px] font-mono text-[var(--text-secondary)]">JOINT REPLAY</span>
                </div>
                <SafeRangeBar
                  cMin={lastPlan.c_min_aes}
                  cMax={lastPlan.c_max_aes}
                  recommended={lastPlan.recommended_aes}
                  totalJobs={lastPlan.job_count}
                />
                {lastPlan.joint_replay?.note && (
                  <div className="rounded-lg surface-subtle px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                    {lastPlan.joint_replay.note}
                  </div>
                )}
                {lastPlan.reason && (
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertTriangle size={13} className="shrink-0" /> {lastPlan.reason}
                  </div>
                )}
              </div>

              {/* Tile 2: Pre-flight vs Actual Tokens */}
              <div className="card p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-1 h-4 rounded-full bg-amber-500" />
                  <h2 className="text-xs font-bold uppercase tracking-wider">Actual vs. Provider Reserved Tokens</h2>
                </div>
                <div className="h-36">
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

              {/* Tile 3: Search Probes Comparison */}
              <div className="card p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-1 h-4 rounded-full bg-blue-500" />
                  <h2 className="text-xs font-bold uppercase tracking-wider">Feasibility Calls (A / B / C vs Linear)</h2>
                </div>
                <div className="h-40">
                  <Bar
                    data={probeChart}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        x: { ticks: { color: chartText, font: { size: 10 } }, grid: { display: false } },
                        y: { ticks: { color: chartText }, grid: { color: chartGrid } },
                      },
                    }}
                  />
                </div>
              </div>

              {/* Tile 4: Instant What-If Sandbox */}
              <div className="card p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-1 h-4 rounded-full bg-violet-500" />
                    <h2 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                      <Sliders size={13} /> Instant What-If Sandbox
                    </h2>
                  </div>
                  <button type="button" onClick={handleServerWhatIf} className="text-[11px] font-semibold text-blue-500 hover:underline">
                    Sync Python
                  </button>
                </div>
                {lastPlan.what_if_jobs ? (
                  <div className="space-y-3 text-xs">
                    <label className="block space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[var(--text-secondary)]">max_output_tokens override</span>
                        <strong className="font-mono tabular-nums">{whatIfMaxOut}</strong>
                      </div>
                      <input type="range" min="128" max="8192" step="128" value={whatIfMaxOut} onChange={(e) => setWhatIfMaxOut(e.target.value)} className="w-full accent-blue-500" />
                    </label>
                    <label className="block space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[var(--text-secondary)]">Quota TPM</span>
                        <strong className="font-mono tabular-nums">{Number(whatIfQuota).toLocaleString()}</strong>
                      </div>
                      <input type="range" min="1000" max="100000" step="1000" value={whatIfQuota} onChange={(e) => setWhatIfQuota(e.target.value)} className="w-full accent-blue-500" />
                    </label>
                    <div className={`rounded-lg px-3 py-2 flex items-center justify-between border font-mono text-[11px] ${
                      instantWhatIf?.feasible
                        ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300"
                        : "bg-rose-500/10 border-rose-500/35 text-rose-700 dark:text-rose-300"
                    }`}>
                      <span>C_min = {instantWhatIf?.c_min ?? "INF"} AES</span>
                      <strong>{instantWhatIf?.feasible ? "✓ PASSES JOINT REPLAY" : "✕ MISSES DEADLINE"}</strong>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-[var(--text-secondary)]">
                    Trace exceeds 1,000 events — use <strong>Sync Python</strong> for server-side What-If.
                  </div>
                )}
              </div>
            </div>

            {lastPlan.gap_analysis && (
              <div className="card p-4 space-y-3 border-amber-500/35">
                <div className="flex items-center gap-2">
                  <span className="w-1 h-4 rounded-full bg-amber-500" />
                  <h2 className="text-xs font-bold uppercase tracking-wider">Split Gap-Closing Quotas</h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg surface-subtle p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">Q_min_envelope (Closed-Form Mode B Inverse)</div>
                    <div className="text-lg font-bold font-mono tabular-nums">
                      {lastPlan.gap_analysis.q_min_envelope?.q_min_envelope_tpm?.toLocaleString() ?? "RPM-Blocked"} TPM
                    </div>
                    <div className="text-[var(--text-secondary)]">{lastPlan.gap_analysis.q_min_envelope?.label}</div>
                  </div>
                  <div className="rounded-lg surface-subtle p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                      Q_min_paced (Mode C · {lastPlan.gap_analysis.q_min_paced_status})
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums">
                      {lastPlan.gap_analysis.q_min_paced_tpm?.toLocaleString() ?? "INFEASIBLE"} TPM
                    </div>
                    <div className="text-[var(--text-secondary)]">{lastPlan.gap_analysis.q_min_paced_label || lastPlan.mode_c?.reason}</div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {ptuResult && (
          <div className="card p-4 space-y-2 border-blue-500/35">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-bold uppercase tracking-wider">
                Separate Azure PTU Estimator (<code>model_specific_ptu_estimator</code>)
              </div>
              <ConfidenceBadge confidence={ptuResult.confidence} />
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">{ptuResult.disclaimer}</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs font-mono">
              <div className="surface-subtle rounded-lg p-2.5">Model: <strong>{ptuResult.model}</strong></div>
              <div className="surface-subtle rounded-lg p-2.5">PTUs: <strong className="text-blue-500">{ptuResult.recommended_ptu}</strong></div>
              <div className="surface-subtle rounded-lg p-2.5">Norm/min: <strong>{ptuResult.normalized_tokens_per_min}</strong></div>
              <div className="surface-subtle rounded-lg p-2.5">Est./mo: <strong>${ptuResult.estimated_monthly_usd.toLocaleString()}</strong></div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
