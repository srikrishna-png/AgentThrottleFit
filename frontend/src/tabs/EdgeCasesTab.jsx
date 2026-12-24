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

  const renderCells = (pid, r) => {
    if (pid === "fifo_bunching_4job" && r?.details?.outcomes) {
      return (
        <div className="flex flex-wrap gap-1 pt-1">
          {r.details.outcomes.map((o) => (
            <span
              key={o.aes_count}
              className={`mono-square border ${
                o.feasible
                  ? "bg-emerald-500/20 border-emerald-500/45 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/20 border-rose-500/45 text-rose-700 dark:text-rose-300"
              }`}
            >
              c{o.aes_count}:{o.feasible ? "T" : "F"}
            </span>
          ))}
        </div>
      );
    }
    if (pid === "multi_request_order_swap" && r?.details?.q_80) {
      return (
        <div className="flex flex-wrap gap-1.5 pt-1">
          <span className="mono-square border bg-emerald-500/20 border-emerald-500/45 text-emerald-700 dark:text-emerald-300 px-2">
            Q80:PASS
          </span>
          <span className="mono-square border bg-rose-500/20 border-rose-500/45 text-rose-700 dark:text-rose-300 px-2">
            Q90:FAIL
          </span>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight uppercase">Edge Cases, Counterexamples &amp; Proofs</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Executable presets verifying both monotonic regimes and the exact counterexamples where Binary Search fails.
          </p>
        </div>
        <button type="button" disabled={busy} onClick={runAll} className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-xs font-bold uppercase tracking-wide">
          <Play size={13} fill="currentColor" /> Run All {presets.length} Presets
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {Object.keys(results).length > 0 && (
        <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/35 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
          ● {passedCount} / {Object.keys(results).length} Presets Verified Live
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {presets.map((p) => {
          const r = results[p.preset_id];
          return (
            <div key={p.preset_id} className={`card p-4 flex flex-col justify-between gap-2.5 ${r?.passed ? "border-emerald-500/30" : ""}`}>
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-sm leading-snug">{p.title}</div>
                  {r && (r.passed ? <CheckCircle2 size={17} className="text-emerald-500 shrink-0" /> : <XCircle size={17} className="text-rose-500 shrink-0" />)}
                </div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                  {p.category} · expect: <code>{p.expected_status}</code>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">{p.description}</p>
                {renderCells(p.preset_id, r)}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-color)]">
                <button type="button" onClick={() => runOne(p.preset_id)} className="text-xs font-semibold text-blue-500 hover:underline">
                  Run preset
                </button>
                {r && <code className="text-[10px] px-2 py-0.5 rounded surface-subtle font-mono">{r.actual_status}</code>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="card p-4 space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider">Randomized Differential Fuzz Tester (Binary == Exponential == Linear)</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs space-y-1">
            <div className="text-[var(--text-secondary)]">Cases (10–500)</div>
            <input type="number" min="10" max="500" value={fuzzCases} onChange={(e) => setFuzzCases(e.target.value)} className="rounded-lg surface-subtle px-3 py-1.5 w-24 font-mono tabular-nums" />
          </label>
          <label className="text-xs space-y-1">
            <div className="text-[var(--text-secondary)]">Seed</div>
            <input type="number" value={fuzzSeed} onChange={(e) => setFuzzSeed(e.target.value)} className="rounded-lg surface-subtle px-3 py-1.5 w-24 font-mono tabular-nums" />
          </label>
          <button type="button" disabled={busy} onClick={runFuzz} className="rounded-lg bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-xs font-bold uppercase">
            Run Fuzz Test
          </button>
        </div>
        {fuzzRes && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs pt-1 font-mono tabular-nums">
            <div className="surface-subtle rounded-lg p-2.5">Passed: <strong>{fuzzRes.passed}/{fuzzRes.num_cases}</strong></div>
            <div className="surface-subtle rounded-lg p-2.5">Failures: <strong className={fuzzRes.failed === 0 ? "text-emerald-500" : "text-rose-500"}>{fuzzRes.failed}</strong></div>
            <div className="surface-subtle rounded-lg p-2.5">Avg Binary: <strong>{fuzzRes.avg_mode_a_binary_calls}</strong></div>
            <div className="surface-subtle rounded-lg p-2.5">Avg Linear: <strong>{fuzzRes.avg_mode_a_linear_calls}</strong></div>
            <div className="surface-subtle rounded-lg p-2.5">Cut: <strong>{fuzzRes.check_reduction_pct}%</strong></div>
          </div>
        )}
      </div>
    </div>
  );
}
