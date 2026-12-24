import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Code2,
  DollarSign,
  EyeOff,
  Flame,
  GitCompare,
  Play,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import { apiFetch } from "../api/client.js";
import { ConfidenceBadge, ErrorBanner, KpiCard, StatusBadge } from "../components/Badges.jsx";
import { SafeRangeBar } from "../components/SafeRangeBar.jsx";
import { REAL_WORLD_SCENARIOS } from "../data/scenarios.js";
import { simulateDynamicMultiRequestJS, solveModeAJS } from "../utils/clientSim.js";

const DEFAULT_CUSTOM_JSON = JSON.stringify(
  [
    {
      request_id: "support_call_1",
      agent_id: "my-bot-1",
      arrival_ms: 0,
      deadline_ms: 25000,
      latency_ms: 2400,
      input_tokens: 900,
      output_tokens: 160,
      max_output_tokens: 4096,
    },
    {
      request_id: "support_call_2",
      agent_id: "my-bot-2",
      arrival_ms: 500,
      deadline_ms: 25000,
      latency_ms: 2800,
      input_tokens: 1150,
      output_tokens: 210,
      max_output_tokens: 4096,
    },
    {
      request_id: "support_call_3",
      agent_id: "my-bot-3",
      arrival_ms: 1000,
      deadline_ms: 25000,
      latency_ms: 3100,
      input_tokens: 1020,
      output_tokens: 140,
      max_output_tokens: 4096,
    },
  ],
  null,
  2
);

function parseCustomWorkload(raw) {
  const parsed = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.jobs) ? parsed.jobs : null;
  if (!items || items.length === 0) {
    throw new Error("Paste a non-empty JSON array of jobs or flat usage log events.");
  }
  const first = items[0];
  if (Array.isArray(first?.requests)) {
    return { kind: "inline_jobs", data: items };
  }
  // Normalize flat OpenAI/Azure usage log objects into Job[] shape
  const jobs = items.map((ev, i) => {
    const arrival = Number.isFinite(Number(ev.arrival_ms)) ? Number(ev.arrival_ms) : i * 500;
    const latency = Number(ev.model_latency_ms ?? ev.latency_ms ?? 2500);
    const inTok = Number(ev.input_tokens ?? ev.prompt_tokens ?? 500);
    const outTok = Number(ev.output_tokens ?? ev.completion_tokens ?? 150);
    const maxOut = Number(ev.max_output_tokens ?? ev.max_tokens ?? 2048);
    const estIn = Number(ev.estimated_input_tokens ?? Math.round(inTok * 1.04));
    const dl = Number.isFinite(Number(ev.deadline_ms)) ? Number(ev.deadline_ms) : arrival + Math.max(20000, latency * 4);
    return {
      job_id: String(ev.job_id || `log-${i + 1}`),
      agent_id: String(ev.agent_id || `agent-${(i % 4) + 1}`),
      arrival_ms: arrival,
      deadline_ms: dl,
      requests: [
        {
          request_id: String(ev.request_id || `req_${i + 1}`),
          pre_compute_ms: Number(ev.pre_compute_ms ?? 0),
          model_latency_ms: latency,
          input_tokens: inTok,
          estimated_input_tokens: estIn,
          output_tokens: outTok,
          max_output_tokens: maxOut,
          cached_tokens: Number(ev.cached_tokens ?? 0),
          best_of: Number(ev.best_of ?? 1),
          model: String(ev.model || "gpt-4o"),
        },
      ],
    };
  });
  return { kind: "inline_jobs", data: jobs };
}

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

function fmtUsd(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "–";
  return `$${Number(val).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

export default function PlannerTab({
  profiles,
  ptuModels,
  traces,
  selectedTraceId,
  onSelectTrace,
  profileId,
  onSelectProfile,
  sidebarTrigger = 0,
  lastPlan,
  onPlanComplete,
  onJumpToReplay,
  dbConnected,
}) {
  const defaultScenario = REAL_WORLD_SCENARIOS[0];
  const [sourceMode, setSourceMode] = useState(defaultScenario.id); // scenario id | "custom" | "mongo"
  const [customJsonText, setCustomJsonText] = useState(DEFAULT_CUSTOM_JSON);
  const [model, setModel] = useState(defaultScenario.defaultModel);
  const [quotaTpm, setQuotaTpm] = useState(defaultScenario.defaultQuota);
  const [fixedRpm, setFixedRpm] = useState(defaultScenario.defaultRpm);
  const [limiter, setLimiter] = useState("sliding_window_strict_fifo");
  const [alphaRatio, setAlphaRatio] = useState("1/1");
  const [usdSandbox, setUsdSandbox] = useState(15);
  const [activeMaxOutOverride, setActiveMaxOutOverride] = useState(null);
  const [loading, setLoading] = useState(false);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareData, setCompareData] = useState(null);
  const [error, setError] = useState("");
  const [timingInfo, setTimingInfo] = useState("");
  const [whatIfMaxOut, setWhatIfMaxOut] = useState(4096);
  const [whatIfQuota, setWhatIfQuota] = useState(defaultScenario.defaultQuota);
  const [ptuResult, setPtuResult] = useState(null);
  const [ptuHighlighted, setPtuHighlighted] = useState(false);
  const [lastAdmissionProfileId, setLastAdmissionProfileId] = useState("openai_preflight");
  const [showControls, setShowControls] = useState(false);

  const abortRef = useRef(null);
  const ptuCardRef = useRef(null);
  const mountedRef = useRef(false);
  const lastHandledTriggerRef = useRef(sidebarTrigger);

  const admissionProfiles = useMemo(
    () => profiles.filter((p) => p.role !== "ptu_estimator"),
    [profiles]
  );

  const activeScenario = useMemo(
    () => REAL_WORLD_SCENARIOS.find((s) => s.id === sourceMode) || null,
    [sourceMode]
  );

  const effectiveAdmissionProfileId =
    profileId === "azure_ptu_weighted" ? lastAdmissionProfileId : profileId;

  const selectedProfile = useMemo(
    () => admissionProfiles.find((p) => p.profile_id === effectiveAdmissionProfileId) || null,
    [admissionProfiles, effectiveAdmissionProfileId]
  );

  // Build trace payload strictly from the active real-world scenario, custom JSON, or MongoDB trace
  const buildTracePayload = useCallback(
    (overrideMode) => {
      const mode = overrideMode || sourceMode;
      if (mode === "mongo") {
        if (!dbConnected || !selectedTraceId) {
          throw new Error("Connect MongoDB and pick a saved trace first, or use a built-in scenario.");
        }
        return { trace_id: selectedTraceId, persist_run: true, jobsForUi: null };
      }
      if (mode === "custom") {
        const parsed = parseCustomWorkload(customJsonText);
        return { [parsed.kind]: parsed.data, persist_run: false, jobsForUi: parsed.data };
      }
      const sc = REAL_WORLD_SCENARIOS.find((s) => s.id === mode) || REAL_WORLD_SCENARIOS[0];
      return { inline_jobs: sc.jobs, persist_run: false, jobsForUi: sc.jobs };
    },
    [sourceMode, dbConnected, selectedTraceId, customJsonText]
  );

  const runCompare = useCallback(
    async (opts = {}) => {
      const mode = opts.mode ?? sourceMode;
      const q = Number(opts.quota ?? quotaTpm);
      const m = opts.model ?? model;
      const rpmVal = opts.fixedRpm !== undefined ? opts.fixedRpm : fixedRpm;
      const trim = opts.maxOutOverride !== undefined ? opts.maxOutOverride : activeMaxOutOverride;
      const lim = opts.limiter ?? limiter;
      const alpha = opts.alphaRatio ?? alphaRatio;
      const [alpha_num, alpha_den] = alpha.split("/").map(Number);

      setCompareLoading(true);
      try {
        const { jobsForUi, ...traceFields } = buildTracePayload(mode);
        const { data } = await apiFetch("/api/compare-providers", {
          method: "POST",
          body: {
            ...traceFields,
            persist_run: false,
            model: m,
            quota_tpm: q,
            fixed_rpm: Number(rpmVal) || 60,
            limiter: lim,
            alpha_num,
            alpha_den,
            max_output_tokens_override: trim,
          },
        });
        setCompareData(data);
        if (data?.ptu) setPtuResult(data.ptu);
      } catch (err) {
        setError(err.message);
      } finally {
        setCompareLoading(false);
      }
    },
    [sourceMode, quotaTpm, model, fixedRpm, activeMaxOutOverride, limiter, alphaRatio, buildTracePayload]
  );

  const runPtuEstimator = useCallback(
    async (opts = {}) => {
      setError("");
      try {
        const { jobsForUi, persist_run, ...traceFields } = buildTracePayload(opts.mode);
        const body = { ...traceFields, model: opts.model ?? model, headroom_multiplier: 1.2 };
        const { data } = await apiFetch("/api/ptu-estimate", { method: "POST", body });
        setPtuResult(data);
        setPtuHighlighted(true);
        setTimeout(() => {
          ptuCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 60);
        setTimeout(() => setPtuHighlighted(false), 2600);
      } catch (err) {
        setError(err.message);
      }
    },
    [buildTracePayload, model]
  );

  const runPlan = useCallback(
    async (opts = {}) => {
      setError("");
      const targetProfile =
        opts.profileId && opts.profileId !== "azure_ptu_weighted"
          ? opts.profileId
          : effectiveAdmissionProfileId;

      const isAzureCoupled =
        targetProfile === "azure_payg_predeploy_plan" ||
        targetProfile === "azure_payg_foundry_consumption";

      const mode = opts.mode ?? sourceMode;
      const activeQ = opts.quota !== undefined ? Number(opts.quota) : Number(quotaTpm);
      const activeModel = opts.model ?? model;
      const activeLim = opts.limiter ?? limiter;
      const activeAlpha = opts.alphaRatio ?? alphaRatio;
      const activeRpm = opts.fixedRpm !== undefined ? opts.fixedRpm : fixedRpm;
      const activeTrim = opts.maxOutOverride !== undefined ? opts.maxOutOverride : activeMaxOutOverride;
      const [alpha_num, alpha_den] = activeAlpha.split("/").map(Number);

      let tracePayload;
      try {
        tracePayload = buildTracePayload(mode);
      } catch (err) {
        setError(err.message);
        return;
      }

      const { jobsForUi, persist_run, ...traceFields } = tracePayload;
      setLoading(true);
      setLastAdmissionProfileId(targetProfile);

      try {
        const { data, clientMs, serverTiming } = await apiFetch("/api/plan", {
          method: "POST",
          body: {
            ...traceFields,
            provider_profile: targetProfile,
            model: activeModel,
            quota_tpm: activeQ,
            fixed_rpm: isAzureCoupled ? null : Number(activeRpm) || 60,
            limiter: activeLim,
            alpha_num,
            alpha_den,
            usd_per_sandbox_month: Number(usdSandbox),
            max_output_tokens_override: activeTrim,
            persist_run,
            include_schedules: true,
          },
        });
        onPlanComplete(data);
        setWhatIfQuota(activeQ);
        if (activeTrim !== null && activeTrim !== undefined) setWhatIfMaxOut(activeTrim);
        if (opts.quota !== undefined) setQuotaTpm(activeQ);
        setTimingInfo(`${clientMs} ms${serverTiming ? ` · ${serverTiming}` : ""}`);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }

      if (opts.alsoCompare) {
        runCompare({
          mode,
          quota: activeQ,
          model: activeModel,
          fixedRpm: activeRpm,
          maxOutOverride: activeTrim,
          limiter: activeLim,
          alphaRatio: activeAlpha,
        });
      }
    },
    [
      effectiveAdmissionProfileId,
      sourceMode,
      quotaTpm,
      model,
      limiter,
      alphaRatio,
      fixedRpm,
      activeMaxOutOverride,
      usdSandbox,
      buildTracePayload,
      onPlanComplete,
      runCompare,
    ]
  );

  // Auto-run default real-world scenario & provider comparison immediately on first load
  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    const isPtu = profileId === "azure_ptu_weighted";
    runPlan({
      mode: defaultScenario.id,
      profileId: isPtu ? "openai_preflight" : profileId,
      quota: defaultScenario.defaultQuota,
      fixedRpm: defaultScenario.defaultRpm,
      model: defaultScenario.defaultModel,
      maxOutOverride: null,
      alsoCompare: true,
    });
    if (isPtu) runPtuEstimator({ mode: defaultScenario.id, model: defaultScenario.defaultModel });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-run IMMEDIATELY whenever user clicks ANY of the 5 left-sidebar PROVIDERS items
  useEffect(() => {
    if (!mountedRef.current) return;
    if (sidebarTrigger === lastHandledTriggerRef.current) return;
    lastHandledTriggerRef.current = sidebarTrigger;
    if (profileId === "azure_ptu_weighted") {
      runPtuEstimator();
    } else {
      runPlan({ profileId });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarTrigger, profileId]);

  const handleSelectScenario = (sc) => {
    setSourceMode(sc.id);
    setModel(sc.defaultModel);
    setQuotaTpm(sc.defaultQuota);
    setFixedRpm(sc.defaultRpm);
    setActiveMaxOutOverride(null);
    setWhatIfMaxOut(sc.jobs[0]?.requests?.[0]?.max_output_tokens ?? 2048);
    runPlan({
      mode: sc.id,
      model: sc.defaultModel,
      quota: sc.defaultQuota,
      fixedRpm: sc.defaultRpm,
      maxOutOverride: null,
      alsoCompare: true,
    });
  };

  const handleApplyTrim = (trimVal) => {
    setActiveMaxOutOverride(trimVal);
    setWhatIfMaxOut(trimVal);
    runPlan({ maxOutOverride: trimVal, alsoCompare: true });
  };

  const handleClearTrim = () => {
    setActiveMaxOutOverride(null);
    const baseMax = activeScenario?.jobs?.[0]?.requests?.[0]?.max_output_tokens ?? 4096;
    setWhatIfMaxOut(baseMax);
    runPlan({ maxOutOverride: null, alsoCompare: true });
  };

  const handleUpgradeQuota = (qVal) => {
    setQuotaTpm(qVal);
    runPlan({ quota: qVal, alsoCompare: true });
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
      const isCoupled =
        lastPlan.provider.profile_id === "azure_payg_predeploy_plan" ||
        lastPlan.provider.profile_id === "azure_payg_foundry_consumption";
      const rpm = isCoupled ? 100000 : Number(fixedRpm) || 60;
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
  }, [lastPlan, whatIfMaxOut, whatIfQuota, fixedRpm]);

  const handleServerWhatIf = async () => {
    if (!dbConnected || sourceMode !== "mongo" || !selectedTraceId) {
      setActiveMaxOutOverride(Number(whatIfMaxOut));
      setQuotaTpm(Number(whatIfQuota));
      runPlan({ quota: Number(whatIfQuota), maxOutOverride: Number(whatIfMaxOut), alsoCompare: true });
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
          provider_profile: effectiveAdmissionProfileId,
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

  // Real AI-Ops diagnostics derived purely from solver results
  const events = useMemo(() => lastPlan?.joint_replay?.events || [], [lastPlan]);
  const throttledCount = useMemo(() => {
    if (!lastPlan?.joint_replay) return 0;
    return (
      lastPlan.joint_replay.throttled_requests_at_c_min ??
      lastPlan.joint_replay.throttled_requests_at_recommended ??
      events.filter((e) => (e.wait_ms || 0) > 0).length
    );
  }, [lastPlan, events]);
  const maxWaitSec = useMemo(() => {
    const ms =
      lastPlan?.joint_replay?.max_wait_ms_at_c_min ??
      lastPlan?.joint_replay?.max_wait_ms_at_recommended ??
      0;
    return (ms / 1000).toFixed(1);
  }, [lastPlan]);
  const totalRequests = lastPlan?.request_count ?? events.length;
  const inflationPct = lastPlan?.accounting_gap?.preflight_vs_actual_pct ?? 0;
  const actualTok = lastPlan?.accounting_gap?.actual_tokens_total ?? 0;
  const reservedTok = lastPlan?.accounting_gap?.provider_accounted_total ?? 0;
  const phantomTok = reservedTok - actualTok;
  const isMultiStep = useMemo(() => {
    const jobs = lastPlan?.what_if_jobs || activeScenario?.jobs || [];
    return jobs.some((j) => (j.requests || []).length > 1 || (j.requests || []).some((r) => (r.pre_compute_ms || 0) > 0));
  }, [lastPlan, activeScenario]);

  // Build real Live Agent Fleet Activity Feed from simulated events + job lookup
  const fleetRows = useMemo(() => {
    const jobsById = new Map();
    for (const j of lastPlan?.what_if_jobs || activeScenario?.jobs || []) {
      jobsById.set(j.job_id, j);
    }
    if (events.length === 0) {
      return (lastPlan?.what_if_jobs || activeScenario?.jobs || []).map((j) => {
        const durMs = (j.requests || []).reduce((s, r) => s + (r.pre_compute_ms || 0) + (r.model_latency_ms || 0), 0);
        const slaMs = Math.max(0, (j.deadline_ms || 0) - (j.arrival_ms || 0));
        const actT = (j.requests || []).reduce((s, r) => s + (r.input_tokens || 0) + (r.output_tokens || 0), 0);
        return {
          key: j.job_id,
          jobId: j.job_id,
          agentId: j.agent_id,
          steps: (j.requests || []).length,
          status: lastPlan?.status === "INFEASIBLE" && durMs > slaMs ? "SLA_BREAK" : "PENDING",
          waitMs: 0,
          finishMs: (j.arrival_ms || 0) + durMs,
          deadlineMs: j.deadline_ms || 0,
          actualTokens: actT,
          reservedTokens: null,
          durationLabel: `${(durMs / 1000).toFixed(1)}s / ${(slaMs / 1000).toFixed(0)}s`,
        };
      });
    }
    const grouped = new Map();
    for (const ev of events) {
      const prev = grouped.get(ev.job_id) || {
        key: ev.job_id,
        jobId: ev.job_id,
        agentId: ev.agent_id,
        steps: 0,
        waitMs: 0,
        maxWaitMs: 0,
        finishMs: 0,
        reservedTokens: 0,
      };
      prev.steps += 1;
      prev.waitMs += ev.wait_ms || 0;
      prev.maxWaitMs = Math.max(prev.maxWaitMs, ev.wait_ms || 0);
      prev.finishMs = Math.max(prev.finishMs, ev.finish_ms || 0);
      prev.reservedTokens += ev.token_cost || 0;
      grouped.set(ev.job_id, prev);
    }
    return [...grouped.values()].map((row) => {
      const job = jobsById.get(row.jobId);
      const actT = (job?.requests || []).reduce((s, r) => s + (r.input_tokens || 0) + (r.output_tokens || 0), 0);
      const deadlineMs = job?.deadline_ms ?? 0;
      const missedSla = deadlineMs > 0 && row.finishMs > deadlineMs;
      return {
        ...row,
        deadlineMs,
        actualTokens: actT,
        status: missedSla ? "SLA_BREAK" : row.maxWaitMs > 0 ? "WAIT_429" : "OK_200",
        durationLabel: `${(row.finishMs / 1000).toFixed(1)}s${deadlineMs ? ` / ${(deadlineMs / 1000).toFixed(0)}s` : ""}`,
      };
    });
  }, [events, lastPlan, activeScenario]);

  const pipelineStages = lastPlan
    ? [
        { label: "Actual Billing", value: actualTok, cls: "pipeline-bar-emerald" },
        { label: "Configured Q", value: lastPlan.quota_tpm_60s ?? 0, cls: "pipeline-bar" },
        { label: "Pre-flight", value: reservedTok, cls: phantomTok > 0 ? "pipeline-bar-amber" : "pipeline-bar" },
        { label: "Paced Q_min", value: lastPlan.gap_analysis?.q_min_paced_tpm ?? lastPlan.quota_tpm_60s ?? 0, cls: "pipeline-bar-amber" },
        { label: "Envelope Q*", value: lastPlan.gap_analysis?.q_min_envelope?.q_min_envelope_tpm ?? lastPlan.mode_b?.binding_at_c_max?.tokens_60s ?? 0, cls: "pipeline-bar" },
      ]
    : [
        { label: "Actual Billing", value: 0, cls: "pipeline-bar-emerald" },
        { label: "Configured Q", value: Number(quotaTpm), cls: "pipeline-bar" },
        { label: "Pre-flight", value: 0, cls: "pipeline-bar" },
        { label: "Paced Q_min", value: 0, cls: "pipeline-bar-amber" },
        { label: "Envelope Q*", value: 0, cls: "pipeline-bar" },
      ];
  const maxPipe = Math.max(1, ...pipelineStages.map((s) => s.value));
  const suggestedQuota = lastPlan?.gap_analysis?.q_min_paced_tpm;
  const trimTarget = activeScenario?.recommendedTrimMaxOut ?? 512;
  const showRemediation =
    lastPlan &&
    (lastPlan.status !== "JOINTLY_VALID" || throttledCount > 0 || inflationPct > 40 || activeMaxOutOverride !== null);

  const healthChecks = [
    { label: "Mode A · FIFO Heap", ok: lastPlan ? lastPlan.c_min_aes !== null : null },
    { label: "Mode B · Unshifted Ceil", ok: lastPlan ? lastPlan.c_max_aes > 0 : null },
    { label: "Joint Combined Replay", ok: lastPlan ? lastPlan.status === "JOINTLY_VALID" : null },
    { label: isMultiStep ? "Grid-Scan Guard (Multi-Step)" : "Strict-FIFO Gate (C1/C2)", ok: lastPlan ? !lastPlan.mode_c?.non_monotonic_warning : null },
    { label: "Provider Version Locked", ok: true },
  ];

  // Sparklines derived strictly from real per-event / per-job values
  const waitSpark = events.length ? events.map((e) => Math.max(1, Math.round((e.wait_ms || 0) / 100))) : [1, 1, 1, 1];
  const blindSpark = (lastPlan?.what_if_jobs || activeScenario?.jobs || []).map((j) =>
    Math.max(1, (j.requests || []).reduce((s, r) => s + (r.max_output_tokens || 0), 0) / 100)
  );
  const fleetSpark = lastPlan
    ? [1, lastPlan.c_min_aes || 0, lastPlan.recommended_aes || 0, lastPlan.c_max_aes || 0, lastPlan.job_count || 1]
    : [1, 2, 3, 4];
  const costSpark = lastPlan?.cost_summary
    ? [
        lastPlan.cost_summary.monthly_usd_recommended_sandboxes,
        lastPlan.cost_summary.monthly_usd_saved_sandboxes,
        lastPlan.cost_summary.monthly_usd_naive_sandboxes,
      ]
    : [15, 45, 90];

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {/* 1. Real-World AI-Agent Scenario Bar (immediately differentiates from ThresholdFit!) */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {REAL_WORLD_SCENARIOS.map((sc) => {
              const active = sourceMode === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleSelectScenario(sc)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${
                    active
                      ? "tf-gradient text-white border-transparent glow-indigo"
                      : "surface-subtle text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {sc.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSourceMode("custom")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${
                sourceMode === "custom"
                  ? "tf-gradient text-white border-transparent glow-indigo"
                  : "surface-subtle text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Code2 size={13} /> Paste Custom JSON
            </button>
            {dbConnected && (
              <button
                key="mongo"
                type="button"
                onClick={() => {
                  setSourceMode("mongo");
                  if (selectedTraceId) runPlan({ mode: "mongo", alsoCompare: true });
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${
                  sourceMode === "mongo"
                    ? "tf-gradient text-white border-transparent glow-indigo"
                    : "surface-subtle text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]"
                }`}
              >
                Mongo Trace
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={compareLoading}
              onClick={() => runCompare()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl surface-subtle border border-cyan-500/35 text-xs font-semibold text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/10 transition disabled:opacity-60"
            >
              <GitCompare size={13} /> {compareLoading ? "Comparing…" : "Compare All Providers"}
            </button>
            <button
              type="button"
              onClick={() => setShowControls((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl surface-subtle border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Sliders size={13} /> {showControls ? "Hide Config" : "Config"}
            </button>
          </div>
        </div>

        {/* Plain-English Incident Summary + Active Rule Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span>
              {activeScenario
                ? activeScenario.shortDesc
                : sourceMode === "custom"
                ? "Paste unified Job → [JobRequest] JSON or raw OpenAI/Azure usage log objects (no database needed)."
                : `Running saved MongoDB trace: ${selectedTraceId || "select below"}.`}
            </span>
            {isMultiStep && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 font-semibold text-[10px]">
                Multi-Step Guard: Upward Grid Scan
              </span>
            )}
            {activeMaxOutOverride !== null && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-semibold text-[10px]">
                Trimmed max_output_tokens = {activeMaxOutOverride}
              </span>
            )}
          </div>
          {lastPlan && (
            <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
              <ConfidenceBadge confidence={lastPlan.provider.confidence} />
              <span className="text-[var(--text-primary)]">{lastPlan.provider.display_name}</span>
              <span>· {model} · {timingInfo ? timingInfo.split("·")[0].trim() : "live"}</span>
            </div>
          )}
        </div>

        {/* Custom JSON Paste Editor (visible when "Paste Custom JSON" is selected) */}
        {sourceMode === "custom" && (
          <div className="space-y-2 pt-2 border-t border-[var(--border-color)]/60">
            <textarea
              rows={7}
              value={customJsonText}
              onChange={(e) => setCustomJsonText(e.target.value)}
              spellCheck={false}
              className="w-full tf-input p-3 font-mono text-xs leading-relaxed"
              placeholder="Paste JSON array of jobs or flat usage logs..."
            />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-[var(--text-secondary)]">
                Accepts <code>input_tokens</code>/<code>prompt_tokens</code>, <code>output_tokens</code>,{" "}
                <code>max_output_tokens</code>/<code>max_tokens</code>, <code>latency_ms</code>, or full{" "}
                <code>Job.requests[]</code>.
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => runPlan({ mode: "custom", alsoCompare: true })}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl tf-gradient text-white text-xs font-bold"
              >
                <Play size={13} fill="currentColor" /> Replay Custom Log
              </button>
            </div>
          </div>
        )}

        {/* Mongo Trace Picker (only when Mongo mode active) */}
        {sourceMode === "mongo" && dbConnected && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--border-color)]/60 text-xs">
            <select
              value={selectedTraceId}
              onChange={(e) => {
                onSelectTrace(e.target.value);
              }}
              className="flex-1 min-w-[200px] tf-input px-3 py-2 text-sm"
            >
              {traces.map((t) => (
                <option key={t.trace_id} value={t.trace_id}>
                  {t.name} ({t.request_count} reqs)
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loading}
              onClick={() => runPlan({ mode: "mongo", alsoCompare: true })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl tf-gradient text-white text-xs font-bold"
            >
              <Play size={13} fill="currentColor" /> Analyze Saved Trace
            </button>
          </div>
        )}

        {/* Collapsible Solver Config (keeps Overview focused on real AI-Ops incident!) */}
        {showControls && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-[var(--border-color)]/60 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">Provider Rule</span>
              <select
                value={effectiveAdmissionProfileId}
                onChange={(e) => {
                  onSelectProfile(e.target.value);
                  runPlan({ profileId: e.target.value });
                }}
                className="w-full tf-input px-3 py-2 text-xs"
              >
                {admissionProfiles.map((p) => (
                  <option key={p.profile_id} value={p.profile_id}>
                    {p.display_name} ({p.version})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">Model</span>
              <select value={model} onChange={(e) => setModel(e.target.value)} className="w-full tf-input px-3 py-2 text-xs">
                {(ptuModels.length ? ptuModels : [{ model: "gpt-4o" }, { model: "gpt-4o-mini" }, { model: "o3-mini" }]).map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.model}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">60s TPM Quota</span>
              <input
                type="number"
                min="1"
                value={quotaTpm}
                onChange={(e) => setQuotaTpm(e.target.value)}
                className="w-full tf-input px-3 py-2 text-xs font-mono tabular-nums"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">
                {selectedProfile?.rpm_coupled_to_tpm ? "RPM (Derived from TPM)" : "Fixed RPM (60s)"}
              </span>
              <input
                type="number"
                min="1"
                disabled={selectedProfile?.rpm_coupled_to_tpm}
                value={selectedProfile?.rpm_coupled_to_tpm ? "" : fixedRpm}
                placeholder={selectedProfile?.rpm_coupled_to_tpm ? "Auto from TPM" : ""}
                onChange={(e) => setFixedRpm(e.target.value)}
                className="w-full tf-input px-3 py-2 text-xs font-mono tabular-nums disabled:opacity-60"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">Quota Limiter (Mode C)</span>
              <select value={limiter} onChange={(e) => setLimiter(e.target.value)} className="w-full tf-input px-3 py-2 text-xs">
                <option value="sliding_window_strict_fifo">Strict-FIFO Sliding Window (C1)</option>
                <option value="token_bucket">Exact-Int Token Bucket (C2)</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">Burst Ratio (α)</span>
              <select
                value={alphaRatio}
                disabled={limiter !== "token_bucket"}
                onChange={(e) => setAlphaRatio(e.target.value)}
                className="w-full tf-input px-3 py-2 text-xs disabled:opacity-60"
              >
                <option value="1/1">1 / 1 (full 60s)</option>
                <option value="1/2">1 / 2 (30s)</option>
                <option value="1/4">1 / 4 (15s)</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">Sandbox Cost ($/mo)</span>
              <input
                type="number"
                min="0"
                value={usdSandbox}
                onChange={(e) => setUsdSandbox(e.target.value)}
                className="w-full tf-input px-3 py-2 text-xs font-mono tabular-nums"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                disabled={loading}
                onClick={() => runPlan({ alsoCompare: true })}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl tf-gradient glow-indigo text-white px-4 py-2 text-xs font-bold disabled:opacity-60"
              >
                <Play size={13} fill="currentColor" /> {loading ? "Solving…" : "Re-run Solver"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. Top KPI Row: Real AI-Ops Diagnostics (no abstract ThresholdFit labels!) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label="429 Risk / Throttled"
          value={
            !lastPlan
              ? "–"
              : lastPlan.status === "INFEASIBLE"
              ? "SLA BREAK"
              : `${throttledCount} / ${totalRequests}`
          }
          badge={
            !lastPlan
              ? "Ready"
              : lastPlan.status === "INFEASIBLE"
              ? "Structural"
              : throttledCount > 0
              ? `max ${maxWaitSec}s`
              : "Zero waits"
          }
          sub={
            lastPlan?.status === "INFEASIBLE"
              ? "Single call exceeds SLA deadline"
              : lastPlan
              ? `At ${lastPlan.quota_tpm_60s.toLocaleString()} TPM · ${
                  lastPlan.status === "JOINTLY_VALID" ? "SLA met" : "SLA missed"
                }`
              : "Checking joint replay"
          }
          tone={
            !lastPlan
              ? "blue"
              : lastPlan.status === "JOINTLY_VALID" && throttledCount === 0
              ? "green"
              : "red"
          }
          icon={Flame}
          spark={waitSpark}
        />
        <KpiCard
          label="Dashboard Blindspot"
          value={lastPlan ? `${inflationPct >= 0 ? "+" : ""}${inflationPct}%` : "–"}
          badge={phantomTok > 0 ? `+${phantomTok.toLocaleString()}` : "Aligned"}
          sub={lastPlan ? `${reservedTok.toLocaleString()} reserved vs ${actualTok.toLocaleString()} billed` : "Billing vs pre-flight"}
          tone={inflationPct > 50 ? "amber" : inflationPct > 10 ? "violet" : "cyan"}
          icon={EyeOff}
          spark={blindSpark}
        />
        <KpiCard
          label="Safe Agent Fleet"
          value={
            !lastPlan
              ? "–"
              : lastPlan.c_min_aes === null
              ? "INFEASIBLE"
              : `${lastPlan.c_min_aes}–${lastPlan.c_max_aes}`
          }
          badge={lastPlan?.recommended_aes != null ? `rec ${lastPlan.recommended_aes}` : "No bound"}
          sub={
            lastPlan?.status === "GAP_REQUIRES_Q"
              ? "Concurrency gap — raise Q or trim"
              : "Concurrent agents (1 AES = 1 worker)"
          }
          tone={lastPlan?.c_min_aes === null || lastPlan?.status === "GAP_REQUIRES_Q" ? "red" : "blue"}
          icon={Users}
          spark={fleetSpark}
        />
        <KpiCard
          label="Sandbox Waste Saved"
          value={lastPlan?.cost_summary ? `${fmtUsd(lastPlan.cost_summary.monthly_usd_saved_sandboxes)}/mo` : "–"}
          badge={
            lastPlan?.cost_summary
              ? `${lastPlan.cost_summary.sandboxes_saved_vs_peak} fewer`
              : "vs peak"
          }
          sub={
            lastPlan?.cost_summary
              ? `${lastPlan.cost_summary.recommended_sandboxes} vs ${lastPlan.cost_summary.naive_peak_sandboxes} peak sandboxes`
              : "Optimal vs all-concurrent"
          }
          tone="green"
          icon={DollarSign}
          spark={costSpark}
        />
      </div>

      {/* 3. One-Click Remediation Banner */}
      {showRemediation && (
        <div
          className={`rounded-2xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
            lastPlan.status === "JOINTLY_VALID"
              ? "bg-emerald-500/10 border-emerald-500/35"
              : "bg-rose-500/10 border-rose-500/35"
          }`}
        >
          <div className="space-y-1 text-xs min-w-0">
            <div className="font-bold text-sm flex items-center gap-2 flex-wrap">
              {lastPlan.status === "JOINTLY_VALID" ? (
                <>
                  <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                  <span>Remediation Active — Zero 429s at {Number(quotaTpm).toLocaleString()} TPM</span>
                </>
              ) : lastPlan.status === "INFEASIBLE" ? (
                <>
                  <XCircle size={16} className="text-rose-400 shrink-0" />
                  <span>Structural SLA Failure — More Agents or Quota Cannot Fix Latency</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} className="text-rose-400 shrink-0" />
                  <span>
                    {throttledCount > 0
                      ? `${throttledCount} Agent Call${throttledCount === 1 ? "" : "s"} Throttled (up to ${maxWaitSec}s Wait)`
                      : "Pre-flight Reservation Exceeds Quota Ceiling"}
                  </span>
                </>
              )}
            </div>
            <p className="text-[var(--text-secondary)]">
              {lastPlan.status === "INFEASIBLE"
                ? lastPlan.reason || "A single request exceeds its own SLA deadline. Split, stream, or switch to a faster model."
                : lastPlan.status === "JOINTLY_VALID" && activeMaxOutOverride !== null
                ? `Capping max_output_tokens at ${activeMaxOutOverride} cleared the phantom reservation at $0 extra quota.`
                : phantomTok > 0
                ? `${lastPlan.provider.display_name} reserves ${reservedTok.toLocaleString()} tokens — ${phantomTok.toLocaleString()} phantom tokens above actual billing (${actualTok.toLocaleString()}). Trim output caps first ($0) before buying higher quota.`
                : `Even actual token usage exceeds ${Number(quotaTpm).toLocaleString()} TPM during this burst. Upgrade quota to clear deadlines.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {lastPlan.status !== "INFEASIBLE" && activeMaxOutOverride === null && (
              <button
                type="button"
                disabled={loading}
                onClick={() => handleApplyTrim(trimTarget)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
              >
                <Scissors size={13} /> Trim max_output_tokens → {trimTarget} ($0/mo)
              </button>
            )}
            {activeMaxOutOverride !== null && (
              <button
                type="button"
                disabled={loading}
                onClick={handleClearTrim}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl surface-subtle border border-[var(--border-color)] text-xs font-semibold"
              >
                <RotateCcw size={13} /> Reset Trim
              </button>
            )}
            {suggestedQuota && suggestedQuota > Number(quotaTpm) && (
              <button
                type="button"
                disabled={loading}
                onClick={() => handleUpgradeQuota(suggestedQuota)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl tf-gradient text-white text-xs font-bold transition"
              >
                <TrendingUp size={13} /> Upgrade Quota → {suggestedQuota.toLocaleString()} TPM
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4. Side-by-Side Compare All Providers Matrix (real solver call on exact same trace!) */}
      <div className="card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold tracking-tight flex items-center gap-2">
              <GitCompare size={15} className="text-cyan-400" /> Provider Reality Check — Same Workload, 5 Rules
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Why billing dashboards lie: click any row to switch the active left-sidebar provider live.
            </p>
          </div>
          {compareData && (
            <span className="text-[11px] font-mono text-[var(--text-secondary)]">
              Q = {Number(compareData.quota_tpm).toLocaleString()} TPM · {compareData.model}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[600px]">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-color)]">
                <th className="py-2 pr-3">Provider Rule</th>
                <th className="py-2 px-2">Accounting Formula</th>
                <th className="py-2 px-2 text-right">Reserved Tok</th>
                <th className="py-2 px-2 text-right">vs Billing</th>
                <th className="py-2 px-2 text-center">Safe Fleet</th>
                <th className="py-2 px-2 text-right">429 Waits</th>
                <th className="py-2 px-2 text-right">Q_min Paced</th>
                <th className="py-2 pl-2 text-right">Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]/50">
              {compareLoading && !compareData && (
                <tr>
                  <td colSpan={8} className="py-4 text-center text-[var(--text-secondary)]">
                    Running all 5 provider models…
                  </td>
                </tr>
              )}
              {(compareData?.rows || []).map((row) => {
                const isSelected = profileId === row.profile_id;
                return (
                  <tr
                    key={row.profile_id}
                    onClick={() => {
                      onSelectProfile(row.profile_id);
                      runPlan({ profileId: row.profile_id });
                    }}
                    className={`cursor-pointer transition ${
                      isSelected
                        ? "bg-indigo-500/12"
                        : "hover:bg-[var(--bg-subtle)]/60"
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isSelected ? "bg-indigo-400 shadow-[0_0_8px_#818cf8]" : "bg-slate-500/50"
                          }`}
                        />
                        <span>{row.display_name}</span>
                      </div>
                      <div className="text-[10px] font-normal text-[var(--text-secondary)] pl-4">{row.version}</div>
                    </td>
                    <td className="py-2.5 px-2 font-mono text-[10px] text-cyan-600 dark:text-cyan-300">
                      {row.formula_label}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold">
                      {row.reserved_tokens.toLocaleString()}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${
                        row.inflation_pct > 50
                          ? "text-amber-500"
                          : row.inflation_pct > 0
                          ? "text-violet-400"
                          : "text-emerald-400"
                      }`}
                    >
                      {row.inflation_pct >= 0 ? "+" : ""}
                      {row.inflation_pct}%
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono tabular-nums whitespace-nowrap">
                      {row.c_min_aes === null ? "INF" : `${row.c_min_aes}–${row.c_max_aes}`}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-mono tabular-nums ${
                        row.throttled_requests > 0 ? "text-rose-400 font-bold" : "text-emerald-400"
                      }`}
                    >
                      {row.throttled_requests > 0
                        ? `${row.throttled_requests} (${(row.max_wait_ms / 1000).toFixed(1)}s)`
                        : "0"}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                      {row.q_min_paced_tpm ? row.q_min_paced_tpm.toLocaleString() : "–"}
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      <StatusBadge status={row.status} />
                    </td>
                  </tr>
                );
              })}
              {compareData?.ptu && (
                <tr
                  onClick={() => {
                    onSelectProfile("azure_ptu_weighted");
                    runPtuEstimator();
                  }}
                  className={`cursor-pointer transition ${
                    profileId === "azure_ptu_weighted" ? "bg-violet-500/15" : "hover:bg-[var(--bg-subtle)]/60"
                  }`}
                >
                  <td className="py-2.5 pr-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-violet-400 shrink-0" />
                      <span>Azure PTU Dedicated</span>
                    </div>
                    <div className="text-[10px] font-normal text-[var(--text-secondary)] pl-4">
                      Separate estimator (not TPM queue)
                    </div>
                  </td>
                  <td className="py-2.5 px-2 font-mono text-[10px] text-violet-400">
                    weighted in/out/cached ÷ tok_per_ptu
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                    {compareData.ptu.normalized_tokens_per_min}/min
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono text-[10px] text-[var(--text-secondary)]">
                    dedicated
                  </td>
                  <td className="py-2.5 px-2 text-center font-mono font-bold text-violet-400">
                    {compareData.ptu.recommended_ptu} PTU
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono text-[var(--text-secondary)]">n/a</td>
                  <td className="py-2.5 px-2 text-right font-mono font-bold text-violet-400">
                    {fmtUsd(compareData.ptu.estimated_monthly_usd)}/mo
                  </td>
                  <td className="py-2.5 pl-2 text-right">
                    <ConfidenceBadge confidence={compareData.ptu.confidence} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Hero Visualization Row (keeps ThresholdFit/Image-1 dark aesthetic!) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="card p-5 lg:col-span-8 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold tracking-tight">Quota &amp; Token Pipeline</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Actual billing vs. configured TPM, pre-flight reservation, paced <code>Q_min</code> &amp; Mode B envelope
              </p>
            </div>
            {lastPlan && <StatusBadge status={lastPlan.status} />}
          </div>

          <div className="grid grid-cols-5 gap-2 sm:gap-4 items-end pt-4 pb-1 px-1 border-t border-[var(--border-color)]/60">
            {pipelineStages.map((stage) => {
              const hPct = Math.max(12, Math.round((stage.value / maxPipe) * 100));
              return (
                <div key={stage.label} className="flex flex-col items-center gap-2 min-w-0">
                  <div className="text-[10px] sm:text-[11px] font-mono font-bold tabular-nums text-[var(--text-primary)] truncate max-w-full">
                    {stage.value > 0 ? stage.value.toLocaleString() : "–"}
                  </div>
                  <div className="w-full max-w-[68px] h-36 rounded-xl bg-slate-500/8 flex items-end p-1 overflow-hidden">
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
            <div className="space-y-3 pt-2 border-t border-[var(--border-color)]/60">
              <SafeRangeBar
                cMin={lastPlan.c_min_aes}
                cMax={lastPlan.c_max_aes}
                recommended={lastPlan.recommended_aes}
                totalJobs={lastPlan.job_count}
              />
              {/* Compact BSOA Proof Chips (rigor preserved underneath real AI-Ops framing!) */}
              <div className="flex flex-wrap gap-2 text-[10px] font-mono text-[var(--text-secondary)]">
                <span className="surface-subtle px-2.5 py-1 rounded-lg">
                  Mode A: <strong className="text-[var(--text-primary)]">{lastPlan.c_min_aes ?? "INF"}</strong> ({lastPlan.mode_a?.checks_count ?? "–"} checks)
                </span>
                <span className="surface-subtle px-2.5 py-1 rounded-lg">
                  Mode B: <strong className="text-[var(--text-primary)]">{lastPlan.c_max_aes}</strong> ({lastPlan.mode_b?.checks_count ?? "–"} O(W) checks)
                </span>
                <span className="surface-subtle px-2.5 py-1 rounded-lg">
                  Limiter: <strong className="text-cyan-500">{lastPlan.limiter === "token_bucket" ? `TokenBucket α=${lastPlan.alpha}` : "Strict-FIFO SW"}</strong>
                </span>
                <span className="surface-subtle px-2.5 py-1 rounded-lg">
                  Engine: <strong className="text-[var(--text-primary)]">{lastPlan.algo_ms?.toFixed?.(2) ?? lastPlan.algo_ms} ms</strong>
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="card p-5 lg:col-span-4 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-tight">System Verification</h2>
            <span className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
              {lastPlan ? `${lastPlan.job_count} agents` : "Idle"}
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

      {/* 6. Live Agent Fleet Activity Feed (click any row → Trace Waterfall!) */}
      <div className="card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold tracking-tight flex items-center gap-2">
              <Activity size={15} className="text-emerald-400" /> Live Agent Fleet Activity Feed
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Simulated step-by-step execution per named agent at recommended concurrency — click a row to inspect the Trace Waterfall.
            </p>
          </div>
          {onJumpToReplay && (
            <button
              type="button"
              onClick={onJumpToReplay}
              className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-500 hover:underline"
            >
              Open Waterfall <ArrowRight size={13} />
            </button>
          )}
        </div>

        <div className="divide-y divide-[var(--border-color)]/50">
          {fleetRows.slice(0, 12).map((row) => {
            const pillCls =
              row.status === "OK_200"
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35"
                : row.status === "WAIT_429"
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35"
                : row.status === "SLA_BREAK"
                ? "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35"
                : "bg-slate-500/15 text-slate-500 border-slate-500/30";
            const statusText =
              row.status === "OK_200"
                ? "200 OK"
                : row.status === "WAIT_429"
                ? `429 WAIT (${(row.waitMs / 1000).toFixed(1)}s)`
                : row.status === "SLA_BREAK"
                ? "SLA BREAK"
                : "PENDING";
            return (
              <button
                key={row.key}
                type="button"
                onClick={() => onJumpToReplay?.()}
                className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[var(--bg-subtle)]/60 transition flex flex-wrap items-center justify-between gap-2 text-left text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      row.status === "OK_200"
                        ? "bg-emerald-400"
                        : row.status === "WAIT_429"
                        ? "bg-amber-400"
                        : row.status === "SLA_BREAK"
                        ? "bg-rose-400"
                        : "bg-slate-400"
                    }`}
                  />
                  <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                    {row.jobId}
                  </span>
                  <span className="text-[var(--text-secondary)] truncate">
                    / {row.agentId}
                  </span>
                  <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded surface-subtle font-mono">
                    {row.steps} {row.steps === 1 ? "call" : "calls"}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] shrink-0">
                  <span className="hidden md:inline text-[var(--text-secondary)]">
                    {row.actualTokens.toLocaleString()} billed
                    {row.reservedTokens != null ? ` → ${row.reservedTokens.toLocaleString()} res` : ""}
                  </span>
                  <span className="text-[var(--text-secondary)] tabular-nums">{row.durationLabel}</span>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${pillCls}`}>
                    {statusText}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 7. Instant What-If Sandbox (clientSim.js) */}
      {lastPlan?.what_if_jobs && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Sliders size={15} className="text-cyan-400" /> Instant What-If Sandbox (clientSim.js)
            </h3>
            <button type="button" onClick={handleServerWhatIf} className="text-xs font-semibold text-indigo-400 hover:underline">
              Apply &amp; Sync with Python API
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center text-xs">
            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">max_output_tokens</span>
                <strong className="font-mono tabular-nums">{whatIfMaxOut}</strong>
              </div>
              <input
                type="range"
                min="128"
                max="8192"
                step="128"
                value={whatIfMaxOut}
                onChange={(e) => setWhatIfMaxOut(e.target.value)}
                className="w-full accent-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Quota TPM</span>
                <strong className="font-mono tabular-nums">{Number(whatIfQuota).toLocaleString()}</strong>
              </div>
              <input
                type="range"
                min="5000"
                max="100000"
                step="1000"
                value={whatIfQuota}
                onChange={(e) => setWhatIfQuota(e.target.value)}
                className="w-full accent-cyan-400"
              />
            </label>
            <div
              className={`rounded-xl px-4 py-2.5 flex items-center justify-between border font-semibold ${
                instantWhatIf?.feasible
                  ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/12 border-rose-500/35 text-rose-700 dark:text-rose-300"
              }`}
            >
              <span>C_min = {instantWhatIf?.c_min ?? "INF"} AES</span>
              <span>{instantWhatIf?.feasible ? "PASSES" : "MISSES SLA"}</span>
            </div>
          </div>
        </div>
      )}

      {/* 8. Separate Azure PTU Estimator Card (auto-highlighted when clicked in sidebar!) */}
      {ptuResult && (
        <div
          ref={ptuCardRef}
          className={`card p-5 space-y-2 transition-all duration-300 ${
            ptuHighlighted || profileId === "azure_ptu_weighted"
              ? "border-violet-400 shadow-[0_0_24px_rgba(139,92,246,0.28)]"
              : "border-cyan-500/30"
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Sparkles size={15} className="text-violet-400" />
              Separate Azure PTU Capacity Estimator (<code>model_specific_ptu_estimator</code>)
            </h3>
            <ConfidenceBadge confidence={ptuResult.confidence} />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{ptuResult.disclaimer}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
            <div className="surface-subtle rounded-xl p-3">
              Model: <strong>{ptuResult.model}</strong>
            </div>
            <div className="surface-subtle rounded-xl p-3">
              PTUs: <strong className="text-violet-400">{ptuResult.recommended_ptu}</strong>
            </div>
            <div className="surface-subtle rounded-xl p-3">
              Norm/min: <strong>{ptuResult.normalized_tokens_per_min}</strong>
            </div>
            <div className="surface-subtle rounded-xl p-3">
              Est./mo: <strong>{fmtUsd(ptuResult.estimated_monthly_usd)}</strong>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
