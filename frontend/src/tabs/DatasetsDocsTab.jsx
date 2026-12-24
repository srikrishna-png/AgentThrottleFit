import React, { useEffect, useState } from "react";
import { Download, ExternalLink, PanelRightClose, PanelRightOpen, Plus, Search, Trash2, Upload } from "lucide-react";
import { apiFetch } from "../api/client.js";
import { ErrorBanner, StatusBadge } from "../components/Badges.jsx";

/** Image 4 (Captuvate)-inspired history view with hero stats, search filter, & collapsible Proof Notes drawer. */
export default function DatasetsDocsTab({ traces, onRefreshTraces, onSelectTrace, dbConnected, maxUploadBytes }) {
  const [runs, setRuns] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [query, setQuery] = useState("");
  const [showNotes, setShowNotes] = useState(true);
  const [selectedRunIds, setSelectedRunIds] = useState([]);
  const [compared, setCompared] = useState([]);
  const [genName, setGenName] = useState("Synthetic Coding Burst");
  const [genKind, setGenKind] = useState("coding_agent_loops");
  const [genJobs, setGenJobs] = useState(40);
  const [genSeed, setGenSeed] = useState(42);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadDbData = async () => {
    if (!dbConnected) return;
    try {
      const [r1, r2] = await Promise.all([apiFetch("/api/runs"), apiFetch("/api/analytics")]);
      setRuns(r1.data.runs || []);
      setAnalytics(r2.data);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadDbData();
  }, [dbConnected]);

  const handleSeed = async () => {
    setError("");
    try {
      const { data } = await apiFetch("/api/traces/seed", { method: "POST" });
      setNotice(`Seeded ${data.seeded_traces} trace(s) and ${data.seeded_runs} run(s).`);
      await onRefreshTraces();
      await loadDbData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleGenerate = async () => {
    setError("");
    try {
      const { data } = await apiFetch("/api/traces/generate", {
        method: "POST",
        body: { name: genName, kind: genKind, num_jobs: Number(genJobs), num_agents: 8, seed: Number(genSeed) },
      });
      setNotice(`Generated ${data.trace.name} (${data.trace.request_count} reqs).`);
      await onRefreshTraces();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("name", file.name.replace(/\.(json|csv)$/i, ""));
    try {
      const { data } = await apiFetch("/api/traces/upload", { method: "POST", body: fd, isForm: true });
      setNotice(`Uploaded ${data.trace.name} (${data.trace.request_count} reqs).`);
      await onRefreshTraces();
    } catch (err) {
      setError(err.message);
    }
    e.target.value = "";
  };

  const handleDeleteTrace = async (tid) => {
    try {
      await apiFetch(`/api/traces/${tid}`, { method: "DELETE" });
      await onRefreshTraces();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCompare = async () => {
    if (selectedRunIds.length < 2) return;
    try {
      const { data } = await apiFetch("/api/runs/compare", { method: "POST", body: { run_ids: selectedRunIds } });
      setCompared(data.runs || []);
    } catch (err) {
      setError(err.message);
    }
  };

  const toggleRun = (rid) => {
    setSelectedRunIds((prev) => (prev.includes(rid) ? prev.filter((x) => x !== rid) : [...prev, rid].slice(-4)));
  };

  const q = query.trim().toLowerCase();
  const filteredTraces = traces.filter((t) => !q || t.name.toLowerCase().includes(q) || t.workload_kind.toLowerCase().includes(q));
  const filteredRuns = runs.filter((r) => !q || r.trace_name.toLowerCase().includes(q) || r.provider_profile.toLowerCase().includes(q) || r.status.toLowerCase().includes(q));

  return (
    <div className="space-y-4">
      {/* Captuvate hero stats strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-6 tabular-nums">
          <div>
            <div className="text-2xl font-bold text-emerald-400">{analytics?.total_runs ?? 0}</div>
            <div className="text-[11px] text-[var(--text-secondary)]">Total Runs</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-cyan-400">{traces.length}</div>
            <div className="text-[11px] text-[var(--text-secondary)]">Saved Traces</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-[var(--text-primary)]">{analytics?.avg_mode_a_calls ?? "–"}</div>
            <div className="text-[11px] text-[var(--text-secondary)]">Avg Mode A Calls</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-[var(--text-primary)]">{(maxUploadBytes / 1048576).toFixed(1)} MB</div>
            <div className="text-[11px] text-[var(--text-secondary)]">Upload Cap</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/docs" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl surface-subtle px-3 py-2 text-xs font-semibold">
            <ExternalLink size={13} /> OpenAPI /docs
          </a>
          {dbConnected && (
            <button type="button" onClick={handleSeed} className="inline-flex items-center gap-1.5 rounded-xl tf-gradient text-white px-3.5 py-2 text-xs font-semibold">
              <Plus size={13} /> Seed Demo Traces
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowNotes((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 text-cyan-600 dark:text-cyan-300 px-3 py-2 text-xs font-semibold"
          >
            {showNotes ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
            {showNotes ? "Hide Proof Notes" : "Show Proof Notes"}
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />
      {notice && <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/35 px-4 py-2 text-xs text-emerald-700 dark:text-emerald-300">{notice}</div>}

      {/* Search bar */}
      <div className="relative">
        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search traces, profiles, workload kinds, statuses…"
          className="w-full tf-input pl-10 pr-4 py-2.5 text-sm"
        />
      </div>

      <div className={`grid grid-cols-1 gap-4 items-start ${showNotes ? "xl:grid-cols-12" : ""}`}>
        <div className={`${showNotes ? "xl:col-span-8" : ""} space-y-4 min-w-0`}>
          {!dbConnected && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
              MongoDB is currently unconfigured/offline. Set <code>MONGODB_URI</code> in <code>.env</code> (local MongoDB or Atlas M0) to enable trace persistence, history, and <code>$facet</code> analytics.
            </div>
          )}

          {dbConnected && (
            <>
              <div className="card p-4 space-y-3">
                <div className="text-sm font-bold">Generate or Upload Agent Trace</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                  <input value={genName} onChange={(e) => setGenName(e.target.value)} className="sm:col-span-2 tf-input px-3 py-2" placeholder="Trace name" />
                  <select value={genKind} onChange={(e) => setGenKind(e.target.value)} className="tf-input px-3 py-2">
                    <option value="fixed_order_burst">Fixed-order burst (BS)</option>
                    <option value="chat_steady">Chat steady (BS)</option>
                    <option value="eval_burst_max_tokens_trap">max_tokens=4096 trap</option>
                    <option value="coding_agent_loops">Coding loops (grid)</option>
                  </select>
                  <div className="flex gap-2">
                    <input type="number" min="1" max="5000" value={genJobs} onChange={(e) => setGenJobs(e.target.value)} className="w-1/2 tf-input px-2 py-2 font-mono tabular-nums" title="Jobs" />
                    <input type="number" value={genSeed} onChange={(e) => setGenSeed(e.target.value)} className="w-1/2 tf-input px-2 py-2 font-mono tabular-nums" title="Seed" />
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" onClick={handleGenerate} className="rounded-xl tf-gradient text-white px-4 py-2 text-xs font-semibold">Generate &amp; Save</button>
                  <label className="inline-flex items-center gap-1.5 rounded-xl surface-subtle px-3 py-2 text-xs font-semibold cursor-pointer">
                    <Upload size={13} /> Upload CSV/JSON
                    <input type="file" accept=".json,.csv" onChange={handleUpload} className="hidden" />
                  </label>
                </div>
              </div>

              <div className="card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-color)] text-sm font-bold">
                  Traces in This View ({filteredTraces.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="surface-subtle text-left font-mono text-[10px] uppercase">
                      <tr>
                        <th className="p-2.5">Name</th>
                        <th className="p-2.5">Kind</th>
                        <th className="p-2.5 text-right">Jobs</th>
                        <th className="p-2.5 text-right">Reqs</th>
                        <th className="p-2.5">Mode C</th>
                        <th className="p-2.5">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)]">
                      {filteredTraces.map((t) => (
                        <tr key={t.trace_id}>
                          <td className="p-2.5 font-medium">{t.name}</td>
                          <td className="p-2.5 font-mono">{t.workload_kind}</td>
                          <td className="p-2.5 text-right tabular-nums">{t.job_count}</td>
                          <td className="p-2.5 text-right tabular-nums">{t.request_count}</td>
                          <td className="p-2.5">{t.has_multi_request_jobs ? "Grid scan" : "Binary search"}</td>
                          <td className="p-2.5 flex items-center gap-2">
                            <button type="button" onClick={() => onSelectTrace(t.trace_id)} className="text-cyan-500 font-semibold underline">Open</button>
                            <button type="button" onClick={() => handleDeleteTrace(t.trace_id)} className="text-rose-500"><Trash2 size={14} /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                  <span className="font-bold text-sm">Run History ({filteredRuns.length})</span>
                  <button type="button" disabled={selectedRunIds.length < 2} onClick={handleCompare} className="rounded-lg surface-subtle px-3 py-1 text-xs font-semibold disabled:opacity-50">
                    Compare ({selectedRunIds.length})
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="surface-subtle text-left font-mono text-[10px] uppercase">
                      <tr>
                        <th className="p-2.5">Pick</th>
                        <th className="p-2.5">Trace</th>
                        <th className="p-2.5">Profile</th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5 text-right">C_min</th>
                        <th className="p-2.5 text-right">C_max</th>
                        <th className="p-2.5">Export</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)] tabular-nums">
                      {filteredRuns.map((r) => (
                        <tr key={r.run_id}>
                          <td className="p-2.5"><input type="checkbox" checked={selectedRunIds.includes(r.run_id)} onChange={() => toggleRun(r.run_id)} /></td>
                          <td className="p-2.5">{r.trace_name}</td>
                          <td className="p-2.5 font-mono">{r.provider_profile}</td>
                          <td className="p-2.5"><StatusBadge status={r.status} /></td>
                          <td className="p-2.5 text-right">{r.c_min_aes ?? "–"}</td>
                          <td className="p-2.5 text-right">{r.c_max_aes ?? "–"}</td>
                          <td className="p-2.5 flex gap-2">
                            <a href={`/api/runs/${r.run_id}/export?format=json`} className="inline-flex items-center gap-1 underline"><Download size={12} /> JSON</a>
                            <a href={`/api/runs/${r.run_id}/export?format=csv`} className="underline">CSV</a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {compared.length >= 2 && (
                <div className="card p-4 overflow-x-auto">
                  <div className="font-bold text-sm mb-2">Run Comparison</div>
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead className="surface-subtle text-left">
                      <tr>
                        <th className="p-2">Run</th>
                        <th className="p-2">Profile</th>
                        <th className="p-2 text-right">C_min</th>
                        <th className="p-2 text-right">C_max</th>
                        <th className="p-2 text-right">Reserved Tok</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)]">
                      {compared.map((r) => (
                        <tr key={r.run_id}>
                          <td className="p-2">{r.run_id}</td>
                          <td className="p-2">{r.provider_profile} ({r.provider_version})</td>
                          <td className="p-2 text-right">{r.c_min_aes ?? "–"}</td>
                          <td className="p-2 text-right">{r.c_max_aes ?? "–"}</td>
                          <td className="p-2 text-right">{r.accounting_gap?.provider_accounted_total?.toLocaleString() ?? "–"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        {/* Collapsible Proof & Architecture Notes Panel (Captuvate-inspired, pure deterministic facts) */}
        {showNotes && (
          <aside className="card p-4 xl:col-span-4 space-y-3 border-cyan-500/30">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400" />
              <div className="text-sm font-bold">Proof &amp; Architecture Notes</div>
            </div>
            <div className="space-y-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              <div className="rounded-xl surface-subtle p-3">
                <strong className="text-[var(--text-primary)] block mb-0.5">Mode A (<code>heapq</code> FIFO)</strong>
                Exact minimum AES count for deterministic <code>(arrival_ms, job_id)</code> FIFO dispatch — not global optimal scheduling.
              </div>
              <div className="rounded-xl surface-subtle p-3">
                <strong className="text-[var(--text-primary)] block mb-0.5">Mode B (Unshifted Ceiling)</strong>
                Sliding windows: <code>60s</code> TPM only; <code>1s/10s</code> RPM only. Prefix sums give <code>O(W_count)</code> per probe.
              </div>
              <div className="rounded-xl surface-subtle p-3">
                <strong className="text-[var(--text-primary)] block mb-0.5">Mode C Guard (C1 / C2)</strong>
                Binary search runs only on fixed-order traces (<code>1 req, pre_compute=0</code>). Multi-request jobs use upward grid scan because <code>Q=80</code> passes while <code>Q=90</code> fails on the 2-job counterexample.
              </div>
              <div className="rounded-xl surface-subtle p-3">
                <strong className="text-[var(--text-primary)] block mb-0.5">50,000-Event Traces</strong>
                Default HTTP upload cap is <strong>{(maxUploadBytes / 1048576).toFixed(1)} MB</strong> (~15k–18k JSON events). Benchmark 50k traces are generated locally/server-side.
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
