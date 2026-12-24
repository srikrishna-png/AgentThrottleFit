import React, { useState } from "react";

const LANE_COLORS = [
  "bg-blue-500",
  "bg-emerald-500",
  "bg-violet-500",
  "bg-cyan-500",
  "bg-pink-500",
  "bg-indigo-500",
];

/** True horizontal Trace Waterfall Gantt (inspired by distributed-trace visualizer). */
export default function ReplayTab({ lastPlan }) {
  const [hovered, setHovered] = useState(null);

  if (!lastPlan) {
    return (
      <div className="card grid-backdrop p-10 text-center text-sm text-[var(--text-secondary)]">
        Run a plan on <strong>Safe Range Planner</strong> first to inspect its horizontal request waterfall, worker lanes, and FIFO bunching matrix.
      </div>
    );
  }

  const events = lastPlan.joint_replay?.events || [];
  const fifo = lastPlan.fifo_bunching_diag;
  const shown = events.slice(0, 60);
  const maxFinish = Math.max(1000, ...shown.map((e) => e.finish_ms));
  const totalWait = events.reduce((s, e) => s + e.wait_ms, 0);
  const throttledCount = events.filter((e) => e.wait_ms > 0).length;
  const pct = (ms) => `${Math.max(0, Math.min(100, (ms / maxFinish) * 100))}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxFinish * f));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight uppercase">Trace Waterfall</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Amber bars = throttled limiter wait (worker held) · Colored bars = LLM execution across AES lanes
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono">
          <span className="px-2.5 py-1 rounded-md surface-subtle">{events.length} spans</span>
          <span className={`px-2.5 py-1 rounded-md border ${throttledCount > 0 ? "bg-amber-500/12 border-amber-500/35 text-amber-600 dark:text-amber-300" : "bg-emerald-500/12 border-emerald-500/35 text-emerald-600 dark:text-emerald-300"}`}>
            {throttledCount} throttled · {totalWait.toLocaleString()} ms wait
          </span>
        </div>
      </div>

      {/* Horizontal Waterfall Viewer */}
      {shown.length > 0 ? (
        <div className="card overflow-hidden">
          {/* Header legend + time ruler */}
          <div className="grid grid-cols-[200px_1fr_76px] border-b border-[var(--border-color)] surface-subtle text-[10px] font-mono text-[var(--text-secondary)] px-3 py-2 items-center">
            <div className="font-bold uppercase">Job / Request / Lane</div>
            <div className="relative h-4">
              {ticks.map((t, idx) => (
                <span
                  key={t}
                  className="absolute top-0"
                  style={{
                    left: `${idx * 25}%`,
                    transform: idx === 4 ? "translateX(-100%)" : idx === 0 ? "none" : "translateX(-50%)",
                  }}
                >
                  {t >= 1000 ? `${(t / 1000).toFixed(1)}s` : `${t}ms`}
                </span>
              ))}
            </div>
            <div className="text-right font-bold uppercase">Span</div>
          </div>

          <div className="divide-y divide-[var(--border-color)] max-h-[460px] overflow-y-auto">
            {shown.map((e) => {
              const barColor = LANE_COLORS[e.worker_idx % LANE_COLORS.length];
              const execMs = Math.max(0, e.finish_ms - e.admit_ms);
              const totalSpan = e.finish_ms - e.ready_ms;
              const isHov = hovered?.request_id === e.request_id && hovered?.job_id === e.job_id;
              return (
                <div
                  key={`${e.job_id}-${e.request_id}`}
                  onMouseEnter={() => setHovered(e)}
                  onMouseLeave={() => setHovered(null)}
                  className={`grid grid-cols-[200px_1fr_76px] items-center px-3 py-2 text-xs transition ${
                    isHov ? "bg-blue-500/10" : "hover:bg-[var(--bg-subtle)]/60"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 pr-2">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-white shrink-0 ${barColor}`}>
                      w{e.worker_idx}
                    </span>
                    <span className="font-mono truncate text-[11px]" title={`${e.job_id} / ${e.request_id}`}>
                      {e.job_id} · {e.request_id}
                    </span>
                  </div>
                  <div className="relative h-5 rounded bg-slate-500/8 overflow-hidden">
                    {/* Wait segment */}
                    {e.wait_ms > 0 && (
                      <div
                        className="absolute top-0.5 bottom-0.5 bg-amber-500/85 rounded-l"
                        style={{ left: pct(e.ready_ms), width: `max(2px, calc(${pct(e.admit_ms)} - ${pct(e.ready_ms)}))` }}
                        title={`Throttled wait: ${e.wait_ms} ms`}
                      />
                    )}
                    {/* Execution segment */}
                    <div
                      className={`absolute top-0.5 bottom-0.5 ${barColor} ${e.wait_ms > 0 ? "rounded-r" : "rounded"} text-[9px] text-white font-mono px-1 flex items-center overflow-hidden whitespace-nowrap`}
                      style={{ left: pct(e.admit_ms), width: `max(3px, calc(${pct(e.finish_ms)} - ${pct(e.admit_ms)}))` }}
                    >
                      {execMs > maxFinish * 0.08 ? `${e.token_cost.toLocaleString()} tok` : ""}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {totalSpan >= 1000 ? `${(totalSpan / 1000).toFixed(1)}s` : `${totalSpan}ms`}
                  </div>
                </div>
              );
            })}
          </div>

          {hovered && (
            <div className="border-t border-[var(--border-color)] surface-subtle px-4 py-2 text-[11px] font-mono flex flex-wrap gap-x-5 gap-y-1">
              <span><strong>{hovered.job_id}/{hovered.request_id}</strong> (w{hovered.worker_idx})</span>
              <span>ready: {hovered.ready_ms}ms</span>
              <span>admit: {hovered.admit_ms}ms</span>
              <span className={hovered.wait_ms > 0 ? "text-amber-500 font-bold" : ""}>wait: {hovered.wait_ms}ms</span>
              <span>finish: {hovered.finish_ms}ms</span>
              <span>reserved: {hovered.token_cost.toLocaleString()} tok</span>
            </div>
          )}
        </div>
      ) : (
        <div className="card p-5 text-xs text-[var(--text-secondary)]">
          No admission event array returned (structural INFEASIBLE or empty trace).
        </div>
      )}

      {/* FIFO Bunching Heatmap Matrix (inspired by compact status-square grids) */}
      {fifo && (
        <div className={`card p-4 space-y-3 ${fifo.has_anomaly ? "border-amber-500/40" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider">
              FIFO Bunching Diagnostic Matrix (Separate from Mode B)
            </h2>
            <span className={`text-[11px] font-bold uppercase ${fifo.has_anomaly ? "text-amber-500" : "text-emerald-500"}`}>
              {fifo.has_anomaly ? `${fifo.anomaly_count} Non-Monotonic Jump(s)` : "Monotonic"}
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">{fifo.note}</p>
          <div className="flex flex-wrap gap-1.5">
            {fifo.outcomes.map((o) => (
              <div
                key={o.aes_count}
                title={`c=${o.aes_count} AES · peak=${o.peak_tokens} / quota=${fifo.quota_tokens}`}
                className={`mono-square border ${
                  o.feasible
                    ? "bg-emerald-500/18 border-emerald-500/45 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/18 border-rose-500/45 text-rose-700 dark:text-rose-300"
                }`}
              >
                {o.aes_count}:{o.feasible ? "T" : "F"}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
