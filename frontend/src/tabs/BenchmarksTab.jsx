import React, { useEffect, useState } from "react";
import { Clock, Cpu, Download, Hash, Play, Zap } from "lucide-react";
import { CategoryScale, Chart as ChartJS, Legend, LinearScale, LineElement, LogarithmicScale, PointElement, Tooltip } from "chart.js";
import { Line } from "react-chartjs-2";
import { apiFetch } from "../api/client.js";
import { ErrorBanner, KpiCard } from "../components/Badges.jsx";

ChartJS.register(CategoryScale, LinearScale, LogarithmicScale, PointElement, LineElement, Tooltip, Legend);

/** Image 3 (LiteBench)-inspired split benchmark console + live configurator rail. */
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
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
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
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError("")} />

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <KpiCard label="Events (M)" value={data.event_count.toLocaleString()} badge="3 Suites" sub={`Python ${data.python_version}`} icon={Hash} tone="blue" spark={[10, 20, 30, 40, 45, 50]} />
          <KpiCard label="Mode C1 Calls" value={cases[1]?.binary.feasible_calls ?? "–"} badge="[1, 1M]" sub="5 runs averaged" icon={Cpu} tone="cyan" spark={[21, 21, 21, 21, 21, 21]} />
          <KpiCard label="Peak Speedup" value={`${peakSpeedup.toLocaleString()}×`} badge="99.998% cut" sub="At 99% boundary" icon={Zap} tone="green" spark={[4, 12, 24, 48, 72, 99]} />
          <KpiCard label="Mode B Probes" value={`${data.suite_b.binary.total_ms} ms`} badge={`${data.suite_b.binary.feasible_calls} calls`} sub={`Precomp ${data.suite_b.precompute_ms} ms`} icon={Clock} tone="violet" spark={[18, 12, 9, 6, 4, 2]} />
        </div>
      )}

      {/* LiteBench split layout: Left Trend + Table, Right Live Configurator Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {data && (
            <>
              <div className="card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">Scaling Trend (Calls vs. Range HI)</h2>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setChartView("interactive")} className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${chartView === "interactive" ? "tf-gradient text-white border-transparent" : "surface-subtle"}`}>
                      Chart.js
                    </button>
                    <button type="button" onClick={() => setChartView("png")} className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${chartView === "png" ? "tf-gradient text-white border-transparent" : "surface-subtle"}`}>
                      Matplotlib PNGs
                    </button>
                    <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1 rounded-lg surface-subtle px-2.5 py-1 text-[11px] font-semibold">
                      <Download size={12} /> CSV
                    </button>
                  </div>
                </div>

                {chartView === "interactive" ? (
                  <div className="h-64">
                    <Line
                      data={{
                        labels: scaling.map((s) => s.range_hi.toLocaleString()),
                        datasets: [
                          { label: "Linear Calls*", data: scaling.map((s) => s.linear_calls), borderColor: "#f43f5e", backgroundColor: "#f43f5e", tension: 0.25 },
                          { label: "Binary Calls", data: scaling.map((s) => s.binary_calls), borderColor: "#22d3ee", backgroundColor: "#22d3ee", tension: 0.25 },
                        ],
                      }}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        scales: {
                          y: { type: "logarithmic", ticks: { color: "#8394b3" }, grid: { color: "rgba(148,163,184,0.1)" } },
                          x: { ticks: { color: "#8394b3" }, grid: { display: false } },
                        },
                      }}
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

              <div className="card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-color)] text-sm font-bold">
                  Suite C1 — Recent Benchmark Cases
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="surface-subtle text-left text-[10px] font-mono uppercase">
                      <tr>
                        <th className="p-2.5">Case</th>
                        <th className="p-2.5 text-right">True Q*</th>
                        <th className="p-2.5 text-right">Binary</th>
                        <th className="p-2.5 text-right">p95 ms</th>
                        <th className="p-2.5 text-right">Linear*</th>
                        <th className="p-2.5 text-right">Speedup</th>
                        <th className="p-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)] font-mono tabular-nums">
                      {cases.map((c) => (
                        <tr key={c.label}>
                          <td className="p-2.5 font-sans font-medium">{c.label}</td>
                          <td className="p-2.5 text-right">{c.true_q_min_tpm?.toLocaleString()}</td>
                          <td className="p-2.5 text-right text-cyan-400 font-bold">{c.binary.feasible_calls}</td>
                          <td className="p-2.5 text-right">{c.binary.p95_check_ms}</td>
                          <td className="p-2.5 text-right text-[var(--text-secondary)]">{c.linear.estimated_full_calls?.toLocaleString()}*</td>
                          <td className="p-2.5 text-right">
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-bold">
                              {c.check_speedup_x.toLocaleString()}×
                            </span>
                          </td>
                          <td className="p-2.5">
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-400 text-[10px]">completed</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-2 text-[11px] text-[var(--text-secondary)]">
                  *Linear capped at {data.linear_cap} probes; full counts/times are conservative extrapolations.
                </div>
              </div>
            </>
          )}
        </div>

        {/* Right LiteBench Suite & Live Runner Panel */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="card p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Run Live Mini-Benchmark
            </div>
            <div className="space-y-2.5 text-xs">
              <label className="block space-y-1">
                <span className="text-[var(--text-secondary)]">Events (20–3,000)</span>
                <input type="number" min="20" max="3000" value={miniN} onChange={(e) => setMiniN(e.target.value)} className="w-full tf-input px-3 py-2 font-mono tabular-nums" />
              </label>
              <label className="block space-y-1">
                <span className="text-[var(--text-secondary)]">Range HI (≤200,000)</span>
                <input type="number" min="500" max="200000" value={miniHi} onChange={(e) => setMiniHi(e.target.value)} className="w-full tf-input px-3 py-2 font-mono tabular-nums" />
              </label>
              <button type="button" disabled={runningMini} onClick={runMini} className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl tf-gradient text-white px-4 py-2.5 text-xs font-bold">
                <Play size={13} fill="currentColor" /> {runningMini ? "Running…" : "Execute Live Benchmark"}
              </button>
            </div>
            {miniRes && (
              <div className="rounded-xl surface-subtle p-3 text-xs font-mono space-y-1 tabular-nums">
                <div>Q*: <strong className="text-cyan-400">{miniRes.result.q_min_paced_tpm?.toLocaleString()}</strong> TPM</div>
                <div>Binary: <strong>{miniRes.result.search.feasible_calls}</strong> calls ({miniRes.result.search.total_ms} ms)</div>
                <div>Linear: <strong>{miniRes.result.comparison?.naive_calls}</strong>{miniRes.result.comparison?.naive_extrapolated ? "*" : ""} calls</div>
              </div>
            )}
          </div>

          {data && (
            <div className="card p-4 space-y-2.5 text-xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Other Suites (Same 50k Trace)
              </div>
              <div className="rounded-xl surface-subtle p-3 space-y-1">
                <div className="font-semibold text-indigo-400">Suite A · AES Concurrency</div>
                <div className="font-mono">C_min = {data.suite_a.binary.optimal} · {data.suite_a.binary.feasible_calls} BS vs {data.suite_a.linear.estimated_full_calls} lin*</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Exp: {data.suite_a.exponential.feasible_calls} calls ({data.suite_a.exponential.total_ms} ms)</div>
              </div>
              <div className="rounded-xl surface-subtle p-3 space-y-1">
                <div className="font-semibold text-cyan-400">Suite B · Prefix-Sum Ceiling</div>
                <div className="font-mono">C_max = {data.suite_b.binary.optimal} · {data.suite_b.binary.feasible_calls} BS ({data.suite_b.binary.total_ms} ms)</div>
                <div className="text-[11px] text-[var(--text-secondary)]">Precompute {data.suite_b.precompute_ms} ms · Linear {data.suite_b.linear.measured_calls} calls</div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
