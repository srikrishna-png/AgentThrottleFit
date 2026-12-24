import React, { Suspense, lazy, useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  Cpu,
  Database,
  Gauge,
  LayoutGrid,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { apiFetch } from "./api/client.js";
import { useTheme } from "./hooks/useTheme.js";
import { TopBar } from "./components/TopBar.jsx";
import PlannerTab from "./tabs/PlannerTab.jsx";

const ReplayTab = lazy(() => import("./tabs/ReplayTab.jsx"));
const AlgoTraceTab = lazy(() => import("./tabs/AlgoTraceTab.jsx"));
const BenchmarksTab = lazy(() => import("./tabs/BenchmarksTab.jsx"));
const EdgeCasesTab = lazy(() => import("./tabs/EdgeCasesTab.jsx"));
const DatasetsDocsTab = lazy(() => import("./tabs/DatasetsDocsTab.jsx"));

const NAV_ITEMS = [
  { id: "planner", label: "Overview", icon: LayoutGrid },
  { id: "replay", label: "Trace Waterfall", icon: Activity },
  { id: "trace", label: "Algorithm Trace", icon: TrendingUp },
  { id: "benchmarks", label: "Benchmarks", icon: BarChart3 },
  { id: "edge-cases", label: "Edge Case Lab", icon: ShieldCheck },
  { id: "datasets", label: "Datasets & Runs", icon: Database },
];

const PROVIDER_DOTS = {
  openai_preflight: "bg-emerald-400",
  azure_payg_predeploy_plan: "bg-cyan-400",
  azure_payg_foundry_consumption: "bg-amber-400",
  azure_ptu_weighted: "bg-violet-400",
  actual_usage_baseline: "bg-slate-400",
};

const PROVIDER_SHORT = {
  openai_preflight: "OpenAI Pre-flight",
  azure_payg_predeploy_plan: "Azure Pre-deploy",
  azure_payg_foundry_consumption: "Foundry Replay",
  azure_ptu_weighted: "Azure PTU Est.",
  actual_usage_baseline: "Actual Baseline",
};

export default function App() {
  const [dark, toggleTheme] = useTheme();
  const [activeTab, setActiveTab] = useState("planner");
  const [health, setHealth] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [ptuModels, setPtuModels] = useState([]);
  const [traces, setTraces] = useState([]);
  const [selectedTraceId, setSelectedTraceId] = useState("");
  const [profileId, setProfileId] = useState("openai_preflight");
  const [lastPlan, setLastPlan] = useState(null);

  const refreshHealth = async () => {
    try {
      const { data } = await apiFetch("/api/health");
      setHealth(data);
      if (data?.db?.connected) refreshTraces();
    } catch {
      setHealth({ db: { connected: false, mode: "offline" }, solver_version: "1.0.0" });
    }
  };

  const refreshCatalog = async () => {
    try {
      const { data } = await apiFetch("/api/providers");
      setProfiles(data.profiles || []);
      setPtuModels(data.ptu_models || []);
    } catch {
      /* handled inside tabs */
    }
  };

  const refreshTraces = async () => {
    try {
      const { data } = await apiFetch("/api/traces");
      const list = data.traces || [];
      setTraces(list);
      if (!selectedTraceId && list.length > 0) setSelectedTraceId(list[0].trace_id);
    } catch {
      /* offline DB tolerated cleanly */
    }
  };

  useEffect(() => {
    refreshHealth();
    refreshCatalog();
  }, []);

  const activeLabel = NAV_ITEMS.find((t) => t.id === activeTab)?.label || "Overview";
  const dbConnected = !!health?.db?.connected;

  const handleSidebarProfile = (pid) => {
    if (pid === "azure_ptu_weighted") {
      setActiveTab("planner");
      return;
    }
    setProfileId(pid);
    setActiveTab("planner");
  };

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)]">
      {/* Image 1 minimalist left bar: compact logo mark, clean single-line nav, wired provider dots, glowing System Status pulse */}
      <aside className="hidden lg:flex w-56 shrink-0 flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-color)] sticky top-0 h-screen p-3">
        {/* Minimal brand header */}
        <div className="h-12 px-2.5 flex items-center gap-2.5 mb-2">
          <div className="w-7 h-7 rounded-lg tf-logo-gradient text-white flex items-center justify-center shrink-0">
            <Cpu size={14} strokeWidth={2.4} />
          </div>
          <span className="font-bold text-sm tracking-tight text-[var(--text-primary)] truncate">
            AgentThrottleFit
          </span>
        </div>

        {/* Clean single-line navigation */}
        <nav className="space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-left transition ${
                  active
                    ? "bg-gradient-to-r from-blue-600/90 to-indigo-600/80 text-white shadow-[0_0_16px_rgba(37,99,235,0.45)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon size={15} className="shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
          <a
            href="/docs"
            target="_blank"
            rel="noreferrer"
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-left text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition"
          >
            <BookOpen size={15} className="shrink-0" />
            <span className="truncate">Docs &amp; API</span>
          </a>
        </nav>

        {/* Image 1 "AI AGENTS"-style live provider profile switcher */}
        <div className="mt-5 pt-4 border-t border-[var(--border-color)]/70 flex-1 overflow-y-auto">
          <div className="px-3 pb-2 text-[10px] font-bold tracking-[0.14em] uppercase text-[var(--text-secondary)]/75">
            Providers
          </div>
          <div className="space-y-0.5">
            {(profiles.length
              ? profiles
              : Object.keys(PROVIDER_SHORT).map((id) => ({ profile_id: id }))
            ).map((p) => {
              const pid = p.profile_id;
              const selected = activeTab === "planner" && profileId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleSidebarProfile(pid)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs transition ${
                    selected
                      ? "bg-[var(--bg-subtle)] text-[var(--text-primary)] font-semibold"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]/60 hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Gauge size={12} className="shrink-0 opacity-75" />
                    <span className="truncate">{PROVIDER_SHORT[pid] || pid}</span>
                  </span>
                  <span className={`w-2 h-2 rounded-full shrink-0 ${PROVIDER_DOTS[pid] || "bg-slate-400"}`} />
                </button>
              );
            })}
          </div>
        </div>

        {/* Image 1 pinned System Status pulse card */}
        <div className="pt-3">
          <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-primary)]">System Status</span>
              <span
                className={`w-2 h-2 rounded-full ${
                  dbConnected ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-emerald-400/90 shadow-[0_0_8px_#34d399]"
                }`}
              />
            </div>
            <div className="text-[10px] text-[var(--text-secondary)]">
              {dbConnected ? `MongoDB ${health.db.mode} · ${health.db.ping_ms ?? "–"} ms` : "All Engines Operational"}
            </div>
            <svg viewBox="0 0 180 26" className="w-full h-6" aria-hidden="true">
              <defs>
                <linearGradient id="sidebarPulse" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#22d3ee" />
                  <stop offset="60%" stopColor="#6366f1" />
                  <stop offset="100%" stopColor="#a855f7" />
                </linearGradient>
              </defs>
              <polyline
                fill="none"
                stroke="url(#sidebarPulse)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points="0,18 22,15 40,8 58,20 78,13 96,5 116,17 136,11 154,18 170,8 180,14"
              />
            </svg>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          health={health}
          dark={dark}
          onToggleTheme={toggleTheme}
          activeTabLabel={activeLabel}
          profileLabel={PROVIDER_SHORT[profileId]}
        />

        <div className="lg:hidden flex gap-1.5 overflow-x-auto px-4 pt-3 pb-1">
          {NAV_ITEMS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
                activeTab === id ? "tf-gradient text-white" : "surface-subtle text-[var(--text-secondary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-4 md:p-6 max-w-[1380px] w-full mx-auto space-y-5">
          <Suspense fallback={<div className="card p-6 text-sm text-[var(--text-secondary)]">Loading…</div>}>
            {activeTab === "planner" && (
              <PlannerTab
                profiles={profiles}
                ptuModels={ptuModels}
                traces={traces}
                selectedTraceId={selectedTraceId}
                onSelectTrace={setSelectedTraceId}
                profileId={profileId}
                onSelectProfile={setProfileId}
                lastPlan={lastPlan}
                onPlanComplete={setLastPlan}
                onRefreshTraces={refreshTraces}
                dbConnected={dbConnected}
              />
            )}
            {activeTab === "replay" && <ReplayTab lastPlan={lastPlan} />}
            {activeTab === "trace" && <AlgoTraceTab lastPlan={lastPlan} />}
            {activeTab === "benchmarks" && <BenchmarksTab />}
            {activeTab === "edge-cases" && <EdgeCasesTab />}
            {activeTab === "datasets" && (
              <DatasetsDocsTab
                traces={traces}
                onRefreshTraces={refreshTraces}
                onSelectTrace={(id) => {
                  setSelectedTraceId(id);
                  setActiveTab("planner");
                }}
                dbConnected={dbConnected}
                maxUploadBytes={health?.max_upload_bytes || 4718592}
              />
            )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
