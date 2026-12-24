import React from "react";

const CONF_STYLES = {
  documented: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  observed: "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30",
  user_configured: "bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30",
};

const STATUS_STYLES = {
  JOINTLY_VALID: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  JOINTLY_VALID_SUBRANGE: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  JOINTLY_INFEASIBLE_UNDER_QUOTA: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  GAP_REQUIRES_Q: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  INFEASIBLE: "bg-rose-600/20 text-rose-800 dark:text-rose-200 border-rose-500/40",
  EMPTY_WORKLOAD: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30",
};

export function ConfidenceBadge({ confidence }) {
  const cls = CONF_STYLES[confidence] || CONF_STYLES.user_configured;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full border ${cls}`}>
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

export function KpiCard({ label, value, sub, tone = "default" }) {
  const accent =
    tone === "green"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "red"
      ? "text-rose-600 dark:text-rose-400"
      : tone === "amber"
      ? "text-amber-600 dark:text-amber-400"
      : tone === "blue"
      ? "text-blue-600 dark:text-blue-400"
      : "text-[var(--text-primary)]";
  return (
    <div className="card p-4 flex flex-col justify-between gap-1">
      <div className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">{label}</div>
      <div className={`text-2xl font-bold tabular-nums ${accent}`}>{value}</div>
      {sub && <div className="text-xs text-[var(--text-secondary)]">{sub}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200 px-4 py-3 text-sm flex items-start justify-between gap-3">
      <span>{message}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="text-xs font-semibold underline shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}
