import React, { Suspense, lazy, useEffect, useState } from "react";
import { Activity, BarChart3, Database, FlaskConical, Gauge, GitBranch } from "lucide-react";
import { apiFetch } from "./api/client.js";
import { useTheme } from "./hooks/useTheme.js";
import { TopBar } from "./components/TopBar.jsx";
import PlannerTab from "./tabs/PlannerTab.jsx";

const ReplayTab = lazy(() => import("./tabs/ReplayTab.jsx"));
const AlgoTraceTab = lazy(() => import("./tabs/AlgoTraceTab.jsx"));
const BenchmarksTab = lazy(() => import("./tabs/BenchmarksTab.jsx"));
const EdgeCasesTab = lazy(() => import("./tabs/EdgeCasesTab.jsx"));
const DatasetsDocsTab = lazy(() => import("./tabs/DatasetsDocsTab.jsx"));

const TABS = [
  { id: "planner", label: "Safe Range Planner", icon: Gauge },
  { id: "replay", label: "Trace Replay", icon: Activity },
  { id: "trace", label: "Algorithm Trace", icon: GitBranch },
  { id: "benchmarks", label: "Benchmarks", icon: BarChart3 },
  { id: "edge-cases", label: "Edge Cases & Proofs", icon: FlaskConical },
  { id: "datasets", label: "Datasets, History & Docs", icon: Database },
];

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
      if (data?.db?.connected) {
        refreshTraces();
      }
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

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar health={health} dark={dark} onToggleTheme={toggleTheme} />

      <div className="flex flex-1 max-w-[1440px] w-full mx-auto">
        <nav className="hidden lg:flex w-60 shrink-0 flex-col gap-1 p-4 border-r border-[var(--border-color)]">
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium text-left transition ${
                  active
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon size={16} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <main className="flex-1 min-w-0 p-4 md:p-6 space-y-5">
          {/* Mobile horizontal tab strip */}
          <div className="lg:hidden flex gap-2 overflow-x-auto pb-1">
            {TABS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border ${
                  activeTab === id
                    ? "bg-blue-600 text-white border-blue-600"
                    : "surface-subtle text-[var(--text-secondary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <Suspense fallback={<div className="card p-6 text-sm text-[var(--text-secondary)]">Loading tab…</div>}>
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
                dbConnected={!!health?.db?.connected}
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
                dbConnected={!!health?.db?.connected}
                maxUploadBytes={health?.max_upload_bytes || 4718592}
              />
            )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
