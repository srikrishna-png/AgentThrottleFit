import React from "react";

const CONF_STYLES = {
  documented: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35",
  observed: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35",
  user_configured: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/35",
};

const STATUS_STYLES = {
  JOINTLY_VALID: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35",
  JOINTLY_VALID_SUBRANGE: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35",
  JOINTLY_INFEASIBLE_UNDER_QUOTA: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35",
  GAP_REQUIRES_Q: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35",
  INFEASIBLE: "bg-rose-600/20 text-rose-700 dark:text-rose-200 border-rose-500/45",
  EMPTY_WORKLOAD: "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
};

const TONE_MAP = {
  green: { icon: "bg-emerald-500/15 text-emerald-400", stroke: "#10b981", pill: "text-emerald-600 dark:text-emerald-400" },
  red: { icon: "bg-rose-500/15 text-rose-400", stroke: "#f43f5e", pill: "text-rose-600 dark:text-rose-400" },
  amber: { icon: "bg-amber-500/15 text-amber-400", stroke: "#f59e0b", pill: "text-amber-600 dark:text-amber-400" },
  blue: { icon: "bg-indigo-500/18 text-indigo-400", stroke: "#6366f1", pill: "text-indigo-600 dark:text-indigo-300" },
  cyan: { icon: "bg-cyan-500/15 text-cyan-400", stroke: "#22d3ee", pill: "text-cyan-600 dark:text-cyan-300" },
  violet: { icon: "bg-violet-500/18 text-violet-400", stroke: "#a855f7", pill: "text-violet-600 dark:text-violet-300" },
};

export function ConfidenceBadge({ confidence }) {
  const cls = CONF_STYLES[confidence] || CONF_STYLES.user_configured;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded-full border ${cls}`}>
      {confidence}
    </span>
  );
}

export function StatusBadge({ status }) {
  const cls = STATUS_STYLES[status] || STATUS_STYLES.EMPTY_WORKLOAD;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-full border ${cls}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-current" />
      {status.replaceAll("_", " ")}
    </span>
  );
}

/** Image 1-inspired slim KPI card: icon tile + title + bold value + real-value sparkline + tag. */
export function KpiCard({ label, value, sub, badge, tone = "blue", icon: Icon, spark = [20, 45, 35, 68, 52, 74] }) {
  const t = TONE_MAP[tone] || TONE_MAP.blue;
  const max = Math.max(1, ...spark);
  const pts = spark
    .map((v, i) => {
      const x = (i / Math.max(1, spark.length - 1)) * 68;
      const y = 20 - (Math.max(0, v) / max) * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div className="card px-4 py-3.5 flex items-center gap-3 min-w-0">
      {Icon && (
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${t.icon}`}>
          <Icon size={17} />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-[var(--text-secondary)] truncate">{label}</div>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold tabular-nums tracking-tight text-[var(--text-primary)] leading-none">
            {value}
          </span>
          {badge && <span className={`text-[10px] font-semibold whitespace-nowrap ${t.pill}`}>{badge}</span>}
        </div>
        {sub && <div className="text-[10px] text-[var(--text-secondary)] truncate mt-0.5" title={sub}>{sub}</div>}
      </div>
      <svg width="70" height="24" viewBox="0 0 70 24" className="hidden 2xl:block shrink-0 opacity-85" aria-hidden="true">
        <polyline fill="none" stroke={t.stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" points={pts} />
      </svg>
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200 px-4 py-3 text-xs font-medium flex items-start justify-between gap-3">
      <span>{message}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="font-bold underline shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}
