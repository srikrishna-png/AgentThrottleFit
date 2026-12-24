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

const BADGE_PILL = {
  green: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  red: "bg-rose-500/15 text-rose-600 dark:text-rose-300",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  blue: "bg-indigo-500/18 text-indigo-600 dark:text-indigo-300",
  violet: "bg-violet-500/18 text-violet-600 dark:text-violet-300",
  cyan: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
  default: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
};

const ICON_TILE = {
  green: "bg-emerald-500/15 text-emerald-500",
  red: "bg-rose-500/15 text-rose-500",
  amber: "bg-amber-500/15 text-amber-500",
  blue: "bg-indigo-500/18 text-indigo-400",
  violet: "bg-violet-500/18 text-violet-400",
  cyan: "bg-cyan-500/15 text-cyan-400",
  default: "bg-slate-500/15 text-slate-400",
};

export function ConfidenceBadge({ confidence }) {
  const cls = CONF_STYLES[confidence] || CONF_STYLES.user_configured;
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-semibold rounded-full border ${cls}`}>
      {confidence}
    </span>
  );
}

export function StatusBadge({ status }) {
  const cls = STATUS_STYLES[status] || STATUS_STYLES.EMPTY_WORKLOAD;
  return (
    <span className={`inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-full border ${cls}`}>
      {status.replaceAll("_", " ")}
    </span>
  );
}

/** Exact ThresholdFit KPI card: label + top-right icon tile + bold number + subtitle + pill tag. */
export function KpiCard({ label, value, sub, badge, tone = "blue", icon: Icon }) {
  const tileCls = ICON_TILE[tone] || ICON_TILE.blue;
  const pillCls = BADGE_PILL[tone] || BADGE_PILL.blue;
  return (
    <div className="card p-5 flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] leading-snug">
          {label}
        </span>
        {Icon && (
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${tileCls}`}>
            <Icon size={17} />
          </div>
        )}
      </div>
      <div className="text-3xl font-bold tabular-nums tracking-tight text-[var(--text-primary)] leading-none">
        {value}
      </div>
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-xs text-[var(--text-secondary)] leading-snug">{sub}</span>
        {badge && (
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 ${pillCls}`}>
            {badge}
          </span>
        )}
      </div>
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200 px-4 py-3 text-sm flex items-start justify-between gap-3">
      <span>{message}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="text-xs font-semibold underline shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}
