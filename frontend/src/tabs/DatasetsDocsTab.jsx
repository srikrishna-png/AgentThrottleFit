import React, { useEffect, useState } from "react";
import { Download, ExternalLink, Plus, Trash2, Upload } from "lucide-react";
import { apiFetch } from "../api/client.js";
import { ErrorBanner, StatusBadge } from "../components/Badges.jsx";

export default function DatasetsDocsTab({ traces, onRefreshTraces, onSelectTrace, dbConnected, maxUploadBytes }) {
  const [runs, setRuns] = useState([]);
  const [analytics, setAnalytics] = useState(null);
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Datasets, Run History &amp; Docs</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            HTTP upload app cap: <strong>{(maxUploadBytes / 1048576).toFixed(1)} MB</strong> (~15k–18k JSON events; 50k benchmarks generate locally/server-side).
          </p>
        </div>
        <div className="flex gap-2">
          <a href="/docs" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg surface-subtle px-3 py-1.5 text-xs font-semibold">
            <ExternalLink size={13} /> OpenAPI /docs
          </a>
          {dbConnected && (
            <button type="button" onClick={handleSeed} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 text-white px-3 py-1.5 text-xs font-semibold">
              <Plus size={13} /> Seed Demo Traces
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />
      {notice && <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/30 px-4 py-2 text-xs text-emerald-700 dark:text-emerald-300">{notice}</div>}

      {!dbConnected && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
          MongoDB is currently unconfigured/offline. Set <code>MONGODB_URI</code> in <code>.env</code> (local MongoDB or Atlas M0) to enable trace persistence, history, and <code>$facet</code> analytics.
        </div>
      )}

      {dbConnected && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="card p-5 space-y-3">
              <h2 className="font-semibold text-sm">Generate Synthetic Agent Trace</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <input value={genName} onChange={(e) => setGenName(e.target.value)} className="col-span-2 rounded-lg surface-subtle px-3 py-2" placeholder="Trace name" />
                <select value={genKind} onChange={(e) => setGenKind(e.target.value)} className="rounded-lg surface-subtle px-3 py-2">
                  <option value="fixed_order_burst">Fixed-order burst (BS eligible)</option>
                  <option value="chat_steady">Chat steady (BS eligible)</option>
                  <option value="eval_burst_max_tokens_trap">Eval max_tokens=4096 trap</option>
                  <option value="coding_agent_loops">Coding loops (multi-request grid)</option>
                </select>
                <div className="flex gap-2">
                  <input type="number" min="1" max="5000" value={genJobs} onChange={(e) => setGenJobs(e.target.value)} className="w-1/2 rounded-lg surface-subtle px-2 py-2 tabular-nums" title="Jobs" />
                  <input type="number" value={genSeed} onChange={(e) => setGenSeed(e.target.value)} className="w-1/2 rounded-lg surface-subtle px-2 py-2 tabular-nums" title="Seed" />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button type="button" onClick={handleGenerate} className="rounded-lg bg-blue-600 text-white px-4 py-2 text-xs font-semibold">Generate &amp; Save</button>
                <label className="inline-flex items-center gap-1.5 rounded-lg surface-subtle px-3 py-2 text-xs font-semibold cursor-pointer">
                  <Upload size={13} /> Upload CSV/JSON
                  <input type="file" accept=".json,.csv" onChange={handleUpload} className="hidden" />
                </label>
              </div>
            </div>

            {analytics && (
              <div className="card p-5 space-y-2">
                <h2 className="font-semibold text-sm">MongoDB <code>$facet</code> Analytics</h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
                  <div className="surface-subtle rounded-lg p-2.5">Runs: <strong>{analytics.total_runs}</strong></div>
                  <div className="surface-subtle rounded-lg p-2.5">Traces: <strong>{analytics.total_traces}</strong></div>
                  <div className="surface-subtle rounded-lg p-2.5">Avg A Calls: <strong>{analytics.avg_mode_a_calls}</strong></div>
                  <div className="surface-subtle rounded-lg p-2.5">Avg B Calls: <strong>{analytics.avg_mode_b_calls}</strong></div>
                  <div className="surface-subtle rounded-lg p-2.5">Avg Total: <strong>{analytics.avg_total_ms} ms</strong></div>
                  <div className="surface-subtle rounded-lg p-2.5">Avg Saved: <strong>{analytics.avg_sandboxes_saved}</strong></div>
                </div>
              </div>
            )}
          </div>

          <div className="card overflow-hidden">
            <div className="p-4 border-b border-[var(--border-color)] font-semibold text-sm">Saved Traces ({traces.length})</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="surface-subtle text-left">
                  <tr>
                    <th className="p-2.5">Name</th>
                    <th className="p-2.5">Kind</th>
                    <th className="p-2.5 text-right">Jobs</th>
                    <th className="p-2.5 text-right">Reqs</th>
                    <th className="p-2.5">Mode C Policy</th>
                    <th className="p-2.5">Anomalies</th>
                    <th className="p-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {traces.map((t) => (
                    <tr key={t.trace_id}>
                      <td className="p-2.5 font-medium">{t.name}</td>
                      <td className="p-2.5 font-mono">{t.workload_kind}</td>
                      <td className="p-2.5 text-right tabular-nums">{t.job_count}</td>
                      <td className="p-2.5 text-right tabular-nums">{t.request_count}</td>
                      <td className="p-2.5">{t.has_multi_request_jobs ? "Grid scan" : "Binary search"}</td>
                      <td className="p-2.5">{t.anomaly_summary?.status || "–"}</td>
                      <td className="p-2.5 flex items-center gap-2">
                        <button type="button" onClick={() => onSelectTrace(t.trace_id)} className="text-blue-600 dark:text-blue-400 font-semibold underline">Open</button>
                        <button type="button" onClick={() => handleDeleteTrace(t.trace_id)} className="text-rose-500"><Trash2 size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="p-4 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
              <span className="font-semibold text-sm">Saved Optimization Runs ({runs.length})</span>
              <button
                type="button"
                disabled={selectedRunIds.length < 2}
                onClick={handleCompare}
                className="rounded-lg surface-subtle px-3 py-1 text-xs font-semibold disabled:opacity-50"
              >
                Compare Selected ({selectedRunIds.length})
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="surface-subtle text-left">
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
                  {runs.map((r) => (
                    <tr key={r.run_id}>
                      <td className="p-2.5"><input type="checkbox" checked={selectedRunIds.includes(r.run_id)} onChange={() => toggleRun(r.run_id)} /></td>
                      <td className="p-2.5">{r.trace_name}</td>
                      <td className="p-2.5 font-mono">{r.provider_profile}</td>
                      <td className="p-2.5"><StatusBadge status={r.status} /></td>
                      <td className="p-2.5 text-right">{r.c_min_aes ?? "–"}</td>
                      <td className="p-2.5 text-right">{r.c_max_aes ?? "–"}</td>
                      <td className="p-2.5 flex gap-2">
                        <a href={`/api/runs/${r.run_id}/export?format=json`} className="inline-flex items-center gap-1 underline"><Download size={12} /> JSON</a>
                        <a href={`/api/runs/${r.run_id}/export?format=csv`} className="inline-flex items-center gap-1 underline">CSV</a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {compared.length >= 2 && (
            <div className="card p-4 overflow-x-auto">
              <div className="font-semibold text-sm mb-2">Run Comparison</div>
              <table className="w-full text-xs tabular-nums">
                <thead className="surface-subtle text-left">
                  <tr>
                    <th className="p-2">Run</th>
                    <th className="p-2">Profile</th>
                    <th className="p-2 text-right">C_min</th>
                    <th className="p-2 text-right">C_max</th>
                    <th className="p-2 text-right">A Calls</th>
                    <th className="p-2 text-right">B Calls</th>
                    <th className="p-2 text-right">Accounted Tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {compared.map((r) => (
                    <tr key={r.run_id}>
                      <td className="p-2 font-mono">{r.run_id}</td>
                      <td className="p-2">{r.provider_profile} ({r.provider_version})</td>
                      <td className="p-2 text-right">{r.c_min_aes ?? "–"}</td>
                      <td className="p-2 text-right">{r.c_max_aes ?? "–"}</td>
                      <td className="p-2 text-right">{r.mode_a_calls}</td>
                      <td className="p-2 text-right">{r.mode_b_calls}</td>
                      <td className="p-2 text-right">{r.accounting_gap?.provider_accounted_total?.toLocaleString() ?? "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Architecture & Proofs Quick Reference */}
      <div className="card p-5 space-y-2 text-xs text-[var(--text-secondary)]">
        <div className="font-semibold text-sm text-[var(--text-primary)]">Scope &amp; Proof Quick Reference</div>
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Mode A (<code>heapq</code> FIFO):</strong> Exact minimum AES count for deterministic <code>(arrival_ms, job_id)</code> FIFO dispatch — not global optimal scheduling.</li>
          <li><strong>Mode B (Conservative Ceiling):</strong> Unshifted sliding windows (<code>60s</code> TPM only; <code>1s/10s</code> RPM only), pre-sorted prefix sums <code>O(W_count)</code> per probe.</li>
          <li><strong>Mode C1/C2 (Quota):</strong> Binary search only on fixed-order traces (<code>1 req, pre_compute=0</code>). Multi-request traces use upward grid scan because throttling can swap order (<code>Q=80</code> pass vs <code>Q=90</code> fail).</li>
          <li><strong>Azure PTU:</strong> Separate <code>model_specific_ptu_estimator</code> reading editable JSON weights — never mixed with sliding-window admission.</li>
        </ul>
      </div>
    </div>
  );
}
