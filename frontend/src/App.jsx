import React, { Suspense, lazy, useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Database,
  Gauge,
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

const NAV_GROUPS = [
  {
    heading: "MAIN",
    items: [
      { id: "planner", label: "Optimizer", sub: "Overview & AES", icon: Gauge },
      { id: "replay", label: "Trace Waterfall", sub: "Lanes & 429 Waits", icon: Activity },
      { id: "trace", label: "Algorithm Trace", sub: "AlgoViz Stepper", icon: TrendingUp },
      { id: "benchmarks", label: "Benchmarks", sub: "50k × 1M Proof", icon: BarChart3 },
      { id: "edge-cases", label: "Edge Case Lab", sub: "Presets & Fuzz", icon: ShieldCheck },
    ],
  },
  {
    heading: "DATA & ANALYSIS",
    items: [{ id: "datasets", label: "Datasets & History", sub: "Traces, Runs & CSV", icon: Database }],
  },
];

const ALL_TABS = NAV_GROUPS.flatMap((g) => g.items);

export default function App() {
  const [dark, toggleTheme] = useTheme();
  const [activeTab, setActiveTab] = useState("planner");
  const [collapsed, setCollapsed] = useState(false);
  const [health, setHealth] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [ptuModels, setPtuModels] = useState([]);
  const [traces, setTraces] = useState([]);
  const [selectedTraceId, setSelectedTraceId] = useState("");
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

  const activeLabel = ALL_TABS.find((t) => t.id === activeTab)?.label || "Optimizer";
  const dbConnected = !!health?.db?.connected;

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)]">
      {/* ThresholdFit sidebar structure + Image 1 glowing System Status pulse footer */}
      <aside
        className={`hidden lg:flex shrink-0 flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-color)] sticky top-0 h-screen transition-all duration-200 ${
          collapsed ? "w-20" : "w-64"
        }`}
      >
        <div
          className={`px-3 border-b border-[var(--border-color)]/60 flex ${
            collapsed ? "py-3 flex-col items-center gap-2" : "h-16 items-center justify-between"
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl tf-logo-gradient text-white flex items-center justify-center shadow-lg shadow-indigo-900/30 shrink-0">
              <TrendingUp size={20} strokeWidth={2.4} />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="font-bold text-[15px] tracking-tight text-[var(--text-primary)] leading-tight truncate">
                  AgentThrottleFit
                </div>
                <div className="text-[11px] text-cyan-500 dark:text-cyan-400 font-medium truncate">
                  Safe AES &amp; Quota Engine
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] shrink-0"
          >
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              {!collapsed && (
                <div className="px-3 pb-1 text-[10px] font-bold tracking-[0.14em] text-[var(--text-secondary)]/75">
                  {group.heading}
                </div>
              )}
              {group.items.map(({ id, label, sub, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    title={collapsed ? `${label} — ${sub}` : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition ${
                      active
                        ? "tf-gradient text-white glow-indigo"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon size={18} className="shrink-0" />
                    {!collapsed && (
                      <div className="min-w-0">
                        <div className={`text-sm font-semibold leading-tight truncate ${active ? "text-white" : "text-[var(--text-primary)]"}`}>
                          {label}
                        </div>
                        <div className={`text-[11px] truncate ${active ? "text-indigo-100" : "text-[var(--text-secondary)]"}`}>
                          {sub}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ))}

          <div className="space-y-1">
            {!collapsed && (
              <div className="px-3 pb-1 text-[10px] font-bold tracking-[0.14em] text-[var(--text-secondary)]/75">
                LEARN
              </div>
            )}
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition"
            >
              <BookOpen size={18} className="shrink-0" />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="text-sm font-semibold leading-tight text-[var(--text-primary)]">Docs &amp; API</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">Swagger /docs</div>
                </div>
              )}
            </a>
          </div>
        </nav>

        {/* Image 1-inspired glowing System Status card */}
        {!collapsed && (
          <div className="p-3">
            <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[var(--text-primary)]">System Status</span>
                <span className={`w-2 h-2 rounded-full ${dbConnected ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-cyan-400 shadow-[0_0_8px_#22d3ee]"}`} />
              </div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                {dbConnected ? `MongoDB ${health.db.mode} · ${health.db.ping_ms ?? "–"} ms` : "Pure Python Engine Ready"}
              </div>
              <svg viewBox="0 0 180 26" className="w-full h-6" aria-hidden="true">
                <defs>
                  <linearGradient id="pulseGrad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#22d3ee" />
                    <stop offset="60%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#a855f7" />
                  </linearGradient>
                </defs>
                <polyline
                  fill="none"
                  stroke="url(#pulseGrad)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points="0,18 20,16 36,9 54,19 72,14 90,6 108,17 128,12 146,18 164,8 180,14"
                />
              </svg>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          health={health}
          dark={dark}
          onToggleTheme={toggleTheme}
          activeTabLabel={activeLabel}
          profileLabel={lastPlan?.provider?.display_name}
        />

        <div className="lg:hidden flex gap-1.5 overflow-x-auto px-4 pt-3 pb-1">
          {ALL_TABS.map(({ id, label }) => (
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
