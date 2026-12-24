import React, { Suspense, lazy, useEffect, useState } from "react";
import { Activity, BarChart3, Cpu, Database, FlaskConical, Gauge, GitBranch } from "lucide-react";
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
    heading: "CONSOLE",
    items: [
      { id: "planner", label: "Safe Range Planner", icon: Gauge },
      { id: "replay", label: "Trace Waterfall", icon: Activity },
    ],
  },
  {
    heading: "VERIFICATION",
    items: [
      { id: "trace", label: "Algorithm Trace", icon: GitBranch },
      { id: "benchmarks", label: "Benchmarks", icon: BarChart3 },
      { id: "edge-cases", label: "Edge Cases & Proofs", icon: FlaskConical },
    ],
  },
  {
    heading: "DATA & DOCS",
    items: [{ id: "datasets", label: "Datasets & History", icon: Database }],
  },
];

const ALL_TABS = NAV_GROUPS.flatMap((g) => g.items);

export default function App() {
  const [dark, toggleTheme] = useTheme();
  const [activeTab, setActiveTab] = useState("planner");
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
      /* handled in tab banners */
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

  const activeLabel = ALL_TABS.find((t) => t.id === activeTab)?.label || "Planner";
  const dbConnected = !!health?.db?.connected;

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)]">
      {/* Persistent dark obsidian command sidebar (Guardian-inspired, complements ThresholdFit light style) */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col justify-between bg-[var(--bg-sidebar)] text-slate-200 border-r border-slate-800/80 sticky top-0 h-screen p-3.5">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-900/40 shrink-0">
              <Cpu size={17} />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm tracking-wide text-white leading-none">AGENTTHROTTLE</div>
              <div className="text-[10px] tracking-[0.18em] text-blue-400 font-semibold mt-1">FIT · AES CONSOLE</div>
            </div>
          </div>

          <nav className="space-y-5">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="space-y-1">
                <div className="px-2.5 text-[10px] font-bold tracking-[0.16em] text-slate-500 mb-1.5">
                  {group.heading}
                </div>
                {group.items.map(({ id, label, icon: Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTab(id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-left transition border ${
                        active
                          ? "bg-blue-600/20 text-blue-300 border-blue-500/40 shadow-sm"
                          : "border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
                      }`}
                    >
                      <Icon size={15} className={active ? "text-blue-400" : ""} />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Live Engine Sync card pinned at bottom (Guardian-inspired) */}
        <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-1.5 text-[11px]">
          <div className="flex items-center gap-2 font-bold tracking-wider uppercase text-slate-200">
            <span className={`w-2 h-2 rounded-full ${dbConnected ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-amber-400"}`} />
            <span>{dbConnected ? "ENGINE SYNCED" : "LOCAL SOLVER"}</span>
          </div>
          <div className="flex justify-between text-slate-400 font-mono">
            <span>{dbConnected ? health.db.mode.toUpperCase() : "DB: OFF"}</span>
            <span className="text-emerald-400">{dbConnected ? `${health.db.ping_ms ?? "–"} ms` : "v1.0.0"}</span>
          </div>
          <div className="text-[10px] text-slate-500">Pure Python · Zero Docker</div>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar health={health} dark={dark} onToggleTheme={toggleTheme} activeTabLabel={activeLabel} />

        {/* Mobile horizontal tab strip */}
        <div className="lg:hidden flex gap-1.5 overflow-x-auto px-4 pt-3 pb-1">
          {ALL_TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                activeTab === id
                  ? "bg-blue-600 text-white border-blue-600"
                  : "surface-subtle text-[var(--text-secondary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-4 md:p-5 max-w-[1440px] w-full mx-auto">
          <Suspense fallback={<div className="card p-6 text-sm text-[var(--text-secondary)]">Loading module…</div>}>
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
