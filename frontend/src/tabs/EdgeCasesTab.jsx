import React, { useEffect, useState } from "react";
import { CheckCircle2, Play, XCircle } from "lucide-react";
import { apiFetch } from "../api/client.js";
import { ErrorBanner } from "../components/Badges.jsx";

export default function EdgeCasesTab() {
  const [presets, setPresets] = useState([]);
  const [results, setResults] = useState({});
  const [fuzzCases, setFuzzCases] = useState(100);
  const [fuzzSeed, setFuzzSeed] = useState(42);
  const [fuzzRes, setFuzzRes] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch("/api/edge-cases")
      .then(({ data }) => setPresets(data.presets || []))
      .catch((err) => setError(err.message));
  }, []);

  const runAll = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await apiFetch("/api/edge-cases/run", { method: "POST", body: {} });
      const map = {};
      for (const r of data.results) map[r.preset_id] = r;
      setResults(map);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const runOne = async (pid) => {
    setError("");
    try {
      const { data } = await apiFetch("/api/edge-cases/run", { method: "POST", body: { preset_id: pid } });
      setResults((prev) => ({ ...prev, [pid]: data.result }));
    } catch (err) {
      setError(err.message);
    }
  };

  const runFuzz = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await apiFetch("/api/edge-cases/fuzz", {
        method: "POST",
        body: { num_cases: Number(fuzzCases), seed: Number(fuzzSeed) },
      });
      setFuzzRes(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const passedCount = Object.values(results).filter((r) => r.passed).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Edge Cases, Counterexamples &amp; Proofs</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Live executable presets proving both where Binary Search holds — and the exact counterexamples where it breaks.
          </p>
        </div>
        <button type="button" disabled={busy} onClick={runAll} className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 text-white px-4 py-2 text-xs font-semibold">
          <Play size={14} /> Run All {presets.length} Presets
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {Object.keys(results).length > 0 && (
        <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/30 px-4 py-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
          {passedCount} / {Object.keys(results).length} Presets Verified Live
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {presets.map((p) => {
          const r = results[p.preset_id];
          return (
            <div key={p.preset_id} className="card p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-sm">{p.title}</div>
                  {r && (r.passed ? <CheckCircle2 size={18} className="text-emerald-500 shrink-0" /> : <XCircle size={18} className="text-rose-500 shrink-0" />)}
                </div>
                <div className="text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">{p.category} · expected: <code>{p.expected_status}</code></div>
                <p className="text-xs text-[var(--text-secondary)]">{p.description}</p>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button type="button" onClick={() => runOne(p.preset_id)} className="text-xs font-semibold text-blue-600 dark:text-blue-400 underline">
                  Run preset
                </button>
                {r && <code className="text-[11px] px-2 py-0.5 rounded surface-subtle">{r.actual_status}</code>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-sm">Randomized Differential Fuzz Tester (Binary == Exponential == Linear)</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs space-y-1">
            <div>Cases (10–500)</div>
            <input type="number" min="10" max="500" value={fuzzCases} onChange={(e) => setFuzzCases(e.target.value)} className="rounded-lg surface-subtle px-3 py-1.5 w-24 tabular-nums" />
          </label>
          <label className="text-xs space-y-1">
            <div>Seed</div>
            <input type="number" value={fuzzSeed} onChange={(e) => setFuzzSeed(e.target.value)} className="rounded-lg surface-subtle px-3 py-1.5 w-24 tabular-nums" />
          </label>
          <button type="button" disabled={busy} onClick={runFuzz} className="rounded-lg bg-blue-600 text-white px-4 py-2 text-xs font-semibold">
            Run Fuzz Test
          </button>
        </div>
        {fuzzRes && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs pt-1 tabular-nums">
            <div className="surface-subtle rounded-lg p-3">Passed: <strong>{fuzzRes.passed} / {fuzzRes.num_cases}</strong></div>
            <div className="surface-subtle rounded-lg p-3">Failures: <strong className={fuzzRes.failed === 0 ? "text-emerald-600" : "text-rose-600"}>{fuzzRes.failed}</strong></div>
            <div className="surface-subtle rounded-lg p-3">Avg Binary: <strong>{fuzzRes.avg_mode_a_binary_calls}</strong></div>
            <div className="surface-subtle rounded-lg p-3">Avg Linear: <strong>{fuzzRes.avg_mode_a_linear_calls}</strong></div>
            <div className="surface-subtle rounded-lg p-3">Cut: <strong>{fuzzRes.check_reduction_pct}%</strong></div>
          </div>
        )}
      </div>
    </div>
  );
}
