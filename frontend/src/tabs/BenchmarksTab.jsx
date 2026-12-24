import React, { useEffect, useState } from "react";
import { Download, Play } from "lucide-react";
import { Chart as ChartJS, CategoryScale, LinearScale, LogarithmicScale, PointElement, LineElement, Tooltip, Legend } from "chart.js";
import { Line } from "react-chartjs-2";
import { apiFetch } from "../api/client.js";
import { ErrorBanner, KpiCard } from "../components/Badges.jsx";

ChartJS.register(CategoryScale, LinearScale, LogarithmicScale, PointElement, LineElement, Tooltip, Legend);

export default function BenchmarksTab() {
  const [data, setData] = useState(null);
  const [chartView, setChartView] = useState("interactive");
  const [error, setError] = useState("");
  const [miniN, setMiniN] = useState(500);
  const [miniHi, setMiniHi] = useState(50000);
  const [miniRes, setMiniRes] = useState(null);
  const [runningMini, setRunningMini] = useState(false);

  useEffect(() => {
    apiFetch("/api/benchmarks/latest")
      .then(({ data: d }) => setData(d))
      .catch((err) => setError(err.message));
  }, []);

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ["Case", "True Q*", "Binary Calls", "Binary ms", "p95 Check ms", "Solves/s", "Exp Calls", "Linear Calls*", "Linear ms*", "Speedup"],
      ...data.suite_c.cases.map((c) => [
        c.label, c.true_q_min_tpm, c.binary.feasible_calls, c.binary.total_ms,
        c.binary.p95_check_ms, c.binary.solves_per_sec, c.exponential.feasible_calls,
        c.linear.estimated_full_calls, c.linear.estimated_full_ms, c.check_speedup_x,
      ]),
    ];
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "agentthrottlefit_benchmarks.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const runMini = async () => {
    setRunningMini(true);
    setError("");
    try {
      const { data: d } = await apiFetch("/api/benchmarks/run", {
        method: "POST",
        body: { num_events: Number(miniN), range_hi: Number(miniHi), aes_count: 20 },
      });
      setMiniRes(d);
    } catch (err) {
      setError(err.message);
    } finally {
      setRunningMini(false);
    }
  };

  const cases = data?.suite_c?.cases || [];
  const scaling = data?.suite_c?.scaling_curve || [];
  const peakSpeedup = cases.length ? Math.max(...cases.map((c) => c.check_speedup_x)) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Benchmarks — 3 Separate Search-Variable Suites</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            <code>M = 50,000</code> events (generated locally/server-side) · 1 warmup + 5 timed runs averaged
          </p>
        </div>
        {data && (
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-lg surface-subtle px-3 py-1.5 text-xs font-semibold">
            <Download size={14} /> Export CSV
          </button>
        )}
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Dataset Size (M)" value={data.event_count.toLocaleString()} sub={`Python ${data.python_version}`} />
            <KpiCard label="Mode C1 Binary Calls" value={cases[1]?.binary.feasible_calls ?? "–"} sub="On [1, 1,000,000] TPM" tone="blue" />
            <KpiCard label="Peak Check Speedup" value={`${peakSpeedup.toLocaleString()}×`} sub="At 99% boundary position" tone="green" />
            <KpiCard label="Mode B Prefix-Sum Probes" value={`${data.suite_b.binary.feasible_calls} calls`} sub={`${data.suite_b.binary.total_ms} ms (precomp ${data.suite_b.precompute_ms} ms)`} />
          </div>

          <div className="card overflow-hidden">
            <div className="p-4 border-b border-[var(--border-color)] flex items-center justify-between">
              <h2 className="font-semibold text-sm">Suite C1 — Strict-FIFO Sliding Window Quota ([1, 1,000,000] TPM)</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="surface-subtle text-left">
                  <tr>
                    <th className="p-2.5">Case</th>
                    <th className="p-2.5 text-right">True Q*</th>
                    <th className="p-2.5 text-right">Binary Calls</th>
                    <th className="p-2.5 text-right">Binary ms</th>
                    <th className="p-2.5 text-right">p95 ms</th>
                    <th className="p-2.5 text-right">Solves/s</th>
                    <th className="p-2.5 text-right">Exp Calls</th>
                    <th className="p-2.5 text-right">Linear Calls*</th>
                    <th className="p-2.5 text-right">Speedup</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)] tabular-nums">
                  {cases.map((c) => (
                    <tr key={c.label}>
                      <td className="p-2.5 font-medium">{c.label}</td>
                      <td className="p-2.5 text-right">{c.true_q_min_tpm?.toLocaleString()}</td>
                      <td className="p-2.5 text-right font-semibold text-blue-600 dark:text-blue-400">{c.binary.feasible_calls}</td>
                      <td className="p-2.5 text-right">{c.binary.total_ms}</td>
                      <td className="p-2.5 text-right">{c.binary.p95_check_ms}</td>
                      <td className="p-2.5 text-right">{c.binary.solves_per_sec}</td>
                      <td className="p-2.5 text-right">{c.exponential.feasible_calls}</td>
                      <td className="p-2.5 text-right">{c.linear.estimated_full_calls?.toLocaleString()}*</td>
                      <td className="p-2.5 text-right font-bold text-emerald-600 dark:text-emerald-400">{c.check_speedup_x.toLocaleString()}×</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2 text-[11px] text-[var(--text-secondary)]">
              *Linear scan capped at {data.linear_cap} probes; full counts/times are conservative extrapolations.
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="card p-4 text-xs space-y-1">
              <div className="font-semibold text-sm">Suite A — AES Concurrency ({data.suite_a.range.join("–")})</div>
              <div>C_min: <strong>{data.suite_a.binary.optimal}</strong> · Binary: <strong>{data.suite_a.binary.feasible_calls}</strong> calls ({data.suite_a.binary.total_ms} ms)</div>
              <div>Exp: <strong>{data.suite_a.exponential.feasible_calls}</strong> calls · Linear est.: <strong>{data.suite_a.linear.estimated_full_calls}</strong> calls</div>
            </div>
            <div className="card p-4 text-xs space-y-1">
              <div className="font-semibold text-sm">Suite B — Unshifted Ceiling ({data.suite_b.agent_count.toLocaleString()} agents)</div>
              <div>Precompute: <strong>{data.suite_b.precompute_ms} ms</strong> · C_max: <strong>{data.suite_b.binary.optimal}</strong></div>
              <div>Binary: <strong>{data.suite_b.binary.feasible_calls}</strong> calls ({data.suite_b.binary.total_ms} ms) vs Linear: <strong>{data.suite_b.linear.measured_calls}</strong> calls ({data.suite_b.linear.measured_ms} ms)</div>
            </div>
          </div>

          <div className="card p-5 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="font-semibold text-sm">Scaling Curves</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => setChartView("interactive")} className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${chartView === "interactive" ? "tf-gradient text-white border-transparent" : "surface-subtle"}`}>
                  Interactive Chart.js
                </button>
                <button type="button" onClick={() => setChartView("png")} className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${chartView === "png" ? "tf-gradient text-white border-transparent" : "surface-subtle"}`}>
                  Matplotlib PNGs
                </button>
              </div>
            </div>

            {chartView === "interactive" ? (
              <div className="h-72">
                <Line
                  data={{
                    labels: scaling.map((s) => s.range_hi.toLocaleString()),
                    datasets: [
                      { label: "Linear Calls*", data: scaling.map((s) => s.linear_calls), borderColor: "#dc2626", backgroundColor: "#dc2626" },
                      { label: "Binary Calls", data: scaling.map((s) => s.binary_calls), borderColor: "#2563eb", backgroundColor: "#2563eb" },
                    ],
                  }}
                  options={{ responsive: true, maintainAspectRatio: false, scales: { y: { type: "logarithmic" } } }}
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {["calls_vs_range", "time_vs_range", "position_invariance"].map((name) => (
                  <img key={name} src={`/api/benchmarks/charts/${name}`} alt={name} className="rounded-lg border border-[var(--border-color)] w-full bg-white" />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <div className="card p-5 space-y-3">
        <h2 className="font-semibold text-sm">Run Safe Live Mini-Benchmark (FastAPI)</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs space-y-1">
            <div>Events (20–3,000)</div>
            <input type="number" min="20" max="3000" value={miniN} onChange={(e) => setMiniN(e.target.value)} className="rounded-lg surface-subtle px-3 py-1.5 w-28 tabular-nums" />
          </label>
          <label className="text-xs space-y-1">
            <div>Range HI (≤200,000)</div>
            <input type="number" min="500" max="200000" value={miniHi} onChange={(e) => setMiniHi(e.target.value)} className="rounded-lg surface-subtle px-3 py-1.5 w-32 tabular-nums" />
          </label>
          <button type="button" disabled={runningMini} onClick={runMini} className="inline-flex items-center gap-1.5 rounded-xl tf-gradient text-white px-4 py-2 text-xs font-semibold">
            <Play size={13} /> {runningMini ? "Running…" : "Run Live"}
          </button>
        </div>
        {miniRes && (
          <div className="text-xs surface-subtle rounded-lg p-3 tabular-nums">
            Optimal Q*: <strong>{miniRes.result.q_min_paced_tpm?.toLocaleString()}</strong> TPM · Binary{" "}
            <strong>{miniRes.result.search.feasible_calls}</strong> calls ({miniRes.result.search.total_ms} ms) vs Linear{" "}
            <strong>{miniRes.result.comparison?.naive_calls}</strong>{miniRes.result.comparison?.naive_extrapolated ? "*" : ""} calls
          </div>
        )}
      </div>
    </div>
  );
}
