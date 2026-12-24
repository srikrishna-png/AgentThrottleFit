import React from "react";

export function SafeRangeBar({ cMin, cMax, recommended, totalJobs }) {
  const maxAxis = Math.max(1, totalJobs || 1, cMin || 0, cMax || 0, recommended || 0);
  const pct = (v) => `${Math.max(0, Math.min(100, (v / maxAxis) * 100))}%`;
  const hasRange = cMin !== null && cMax !== null && cMin <= cMax;

  return (
    <div className="space-y-2">
      <div className="flex justify-between text-xs text-[var(--text-secondary)]">
        <span>0 AES</span>
        <span>
          {hasRange
            ? `Unthrottled Interval: [${cMin}, ${cMax}] AES`
            : cMin !== null && cMax !== null
            ? `Overconstrained Gap: C_min=${cMin} > C_max=${cMax}`
            : "Structural INFEASIBLE"}
        </span>
        <span>{maxAxis} AES (peak)</span>
      </div>
      <div className="relative h-8 rounded-lg surface-subtle overflow-hidden">
        {hasRange && (
          <div
            className="absolute top-0 bottom-0 bg-emerald-500/25 border-x-2 border-emerald-600"
            style={{ left: pct(cMin), width: `calc(${pct(cMax)} - ${pct(cMin)} + 4px)` }}
          />
        )}
        {!hasRange && cMin !== null && cMax !== null && (
          <div
            className="absolute top-0 bottom-0 bg-rose-500/25 border-x-2 border-rose-600"
            style={{ left: pct(cMax), width: `calc(${pct(cMin)} - ${pct(cMax)} + 4px)` }}
          />
        )}
        {recommended !== null && recommended !== undefined && (
          <div
            className="absolute top-0 bottom-0 w-1 bg-indigo-500"
            style={{ left: pct(recommended) }}
            title={`Recommended: ${recommended} AES`}
          />
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)]">
        <span><strong className="text-[var(--text-primary)]">C_min (Mode A FIFO):</strong> {cMin ?? "INFEASIBLE"} AES</span>
        <span><strong className="text-[var(--text-primary)]">C_max (Mode B Envelope):</strong> {cMax ?? "–"} AES</span>
        <span><strong className="text-indigo-500 dark:text-indigo-400">Recommended (Joint Replay):</strong> {recommended ?? "–"} AES</span>
      </div>
    </div>
  );
}
