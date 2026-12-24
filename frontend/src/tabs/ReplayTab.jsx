import React from "react";
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip, Legend } from "chart.js";
import { Bar } from "react-chartjs-2";

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend);

export default function ReplayTab({ lastPlan }) {
  if (!lastPlan) {
    return (
      <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
        Run a plan on <strong>Safe Range Planner</strong> first to inspect its worker Gantt, throttled waits, and FIFO bunching diagnostics.
      </div>
    );
  }

  const events = lastPlan.joint_replay?.events || [];
  const fifo = lastPlan.fifo_bunching_diag;
  const shown = events.slice(0, 40);

  const ganttData = {
    labels: shown.map((e) => e.request_id),
    datasets: [
      {
        label: "Wait (throttled ms)",
        data: shown.map((e) => e.wait_ms),
        backgroundColor: "#f59e0b",
      },
      {
        label: "Model Latency (ms)",
        data: shown.map((e) => Math.max(0, e.finish_ms - e.admit_ms)),
        backgroundColor: "#2563eb",
      },
    ],
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Trace Replay &amp; Bottleneck Timeline</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Admission waits hold the AES worker continuously. Showing {shown.length} of {events.length} request admission events.
        </p>
      </div>

      {shown.length > 0 ? (
        <div className="card p-5 space-y-3">
          <h2 className="font-semibold text-sm">Request Wait vs. Model Execution (ms)</h2>
          <div className="h-72">
            <Bar
              data={ganttData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                scales: { x: { stacked: true }, y: { stacked: true, title: { display: true, text: "ms" } } },
              }}
            />
          </div>
        </div>
      ) : (
        <div className="card p-5 text-sm text-[var(--text-secondary)]">
          No admission event array returned (structural INFEASIBLE or empty trace).
        </div>
      )}

      {fifo && (
        <div className={`card p-5 space-y-2 ${fifo.has_anomaly ? "border-amber-500/40" : ""}`}>
          <h2 className="font-semibold text-sm">
            FIFO Bunching Diagnostic (Separate from Mode B Envelope):{" "}
            <span className={fifo.has_anomaly ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}>
              {fifo.has_anomaly ? `${fifo.anomaly_count} NON-MONOTONIC JUMP(S)` : "MONOTONIC ON THIS TRACE"}
            </span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">{fifo.note}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            {fifo.outcomes.map((o) => (
              <div
                key={o.aes_count}
                className={`px-2.5 py-1 rounded-lg text-xs border tabular-nums ${
                  o.feasible
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300"
                }`}
              >
                c={o.aes_count}: {o.feasible ? "T" : "F"} ({o.peak_tokens})
              </div>
            ))}
          </div>
        </div>
      )}

      {shown.length > 0 && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="surface-subtle text-left">
                <tr>
                  <th className="p-2.5">Job</th>
                  <th className="p-2.5">Request</th>
                  <th className="p-2.5">Worker</th>
                  <th className="p-2.5 text-right">Ready (ms)</th>
                  <th className="p-2.5 text-right">Admit (ms)</th>
                  <th className="p-2.5 text-right">Wait (ms)</th>
                  <th className="p-2.5 text-right">Finish (ms)</th>
                  <th className="p-2.5 text-right">Reserved Tok</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)] tabular-nums">
                {shown.map((e) => (
                  <tr key={`${e.job_id}-${e.request_id}`}>
                    <td className="p-2.5 font-mono">{e.job_id}</td>
                    <td className="p-2.5 font-mono">{e.request_id}</td>
                    <td className="p-2.5">w{e.worker_idx}</td>
                    <td className="p-2.5 text-right">{e.ready_ms.toLocaleString()}</td>
                    <td className="p-2.5 text-right">{e.admit_ms.toLocaleString()}</td>
                    <td className={`p-2.5 text-right font-semibold ${e.wait_ms > 0 ? "text-amber-600 dark:text-amber-400" : ""}`}>
                      {e.wait_ms.toLocaleString()}
                    </td>
                    <td className="p-2.5 text-right">{e.finish_ms.toLocaleString()}</td>
                    <td className="p-2.5 text-right">{e.token_cost.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
