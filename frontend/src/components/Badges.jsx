import React from "react";

const CONF_STYLES = {
  documented: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35",
  observed: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35",
  user_configured: "bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/35",
};

const STATUS_STYLES = {
  JOINTLY_VALID: {
    pill: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35",
    dot: "bg-emerald-500",
  },
  JOINTLY_VALID_SUBRANGE: {
    pill: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35",
    dot: "bg-amber-500",
  },
  JOINTLY_INFEASIBLE_UNDER_QUOTA: {
    pill: "bg-rose-500/14 text-rose-700 dark:text-rose-300 border-rose-500/40",
    dot: "bg-rose-500",
  },
  GAP_REQUIRES_Q: {
    pill: "bg-rose-500/14 text-rose-700 dark:text-rose-300 border-rose-500/40",
    dot: "bg-rose-500",
  },
  INFEASIBLE: {
    pill: "bg-rose-600/18 text-rose-800 dark:text-rose-200 border-rose-500/45",
    dot: "bg-rose-500",
  },
  EMPTY_WORKLOAD: {
    pill: "bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/30",
    dot: "bg-slate-400",
  },
};

export function ConfidenceBadge({ confidence }) {
  const cls = CONF_STYLES[confidence] || CONF_STYLES.user_configured;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded border ${cls}`}>
      {confidence}
    </span>
  );
}

export function StatusBadge({ status }) {
  const cfg = STATUS_STYLES[status] || STATUS_STYLES.EMPTY_WORKLOAD;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider rounded-lg border ${cfg.pill}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {status.replaceAll("_", " ")}
    </span>
  );
}

/** Guardian-inspired KPI card: icon tile + uppercase micro-label + bold metric + thin bottom status bar. */
export function KpiCard({ label, value, sub, tone = "blue", icon: Icon, barPct = 100 }) {
  const palette = {
    green: { text: "text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500", iconBg: "bg-emerald-500/12 text-emerald-500" },
    red: { text: "text-rose-600 dark:text-rose-400", bar: "bg-rose-500", iconBg: "bg-rose-500/12 text-rose-500" },
    amber: { text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500", iconBg: "bg-amber-500/12 text-amber-500" },
    blue: { text: "text-blue-600 dark:text-blue-400", bar: "bg-blue-500", iconBg: "bg-blue-500/12 text-blue-500" },
    violet: { text: "text-violet-600 dark:text-violet-400", bar: "bg-violet-500", iconBg: "bg-violet-500/12 text-violet-500" },
    default: { text: "text-[var(--text-primary)]", bar: "bg-slate-400", iconBg: "bg-slate-500/12 text-slate-400" },
  }[tone] || { text: "text-[var(--text-primary)]", bar: "bg-blue-500", iconBg: "bg-blue-500/12 text-blue-500" };

  const clamped = Math.max(8, Math.min(100, Number.isFinite(barPct) ? barPct : 100));

  return (
    <div className="card p-3.5 flex flex-col justify-between gap-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {Icon && (
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${palette.iconBg}`}>
              <Icon size={14} />
            </div>
          )}
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] leading-tight">
            {label}
          </span>
        </div>
      </div>
      <div>
        <div className={`text-2xl font-bold tabular-nums leading-tight ${palette.text}`}>{value}</div>
        {sub && <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate" title={sub}>{sub}</div>}
      </div>
      <div className="h-1 w-full rounded-full bg-slate-500/15 overflow-hidden">
        <div className={`h-full rounded-full ${palette.bar}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200 px-4 py-2.5 text-xs font-medium flex items-start justify-between gap-3">
      <span>{message}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="font-bold underline shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}
