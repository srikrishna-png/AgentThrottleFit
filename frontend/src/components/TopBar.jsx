import React, { useState } from "react";
import { Activity, Database, Moon, Sun } from "lucide-react";

export function TopBar({ health, dark, onToggleTheme, activeTabLabel, onQuickDocs }) {
  const [open, setOpen] = useState(false);
  const db = health?.db;
  const connected = db?.connected;

  return (
    <header className="sticky top-0 z-20 h-13 border-b border-[var(--border-color)] bg-[var(--bg-surface)]/90 backdrop-blur px-4 md:px-5 flex items-center justify-between gap-3">
      {/* Left status telemetry pills (Guardian-inspired) */}
      <div className="flex items-center gap-2 min-w-0">
        <span className="lg:hidden font-bold text-sm tracking-tight mr-1">AgentThrottleFit</span>
        <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md surface-subtle text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
          <Activity size={12} className="text-blue-500" />
          <span>{activeTabLabel}</span>
        </span>
        <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md surface-subtle text-[11px] font-mono text-[var(--text-secondary)]">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          <span>SOLVER v{health?.solver_version || "1.0.0"}</span>
        </span>
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-2 shrink-0 relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono uppercase tracking-wide whitespace-nowrap ${
            connected
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
          }`}
        >
          <Database size={12} />
          <span>{!health ? "CHECKING" : connected ? `${db.mode} ${db.ping_ms ?? "–"}ms` : "DB OFFLINE"}</span>
        </button>

        {open && (
          <div className="absolute right-10 top-9 w-72 card p-3 text-xs space-y-1.5 shadow-xl z-30">
            <div className="font-semibold text-[var(--text-primary)]">Engine &amp; Database Telemetry</div>
            <div>Solver Version: <code className="font-mono">{health?.solver_version || "–"}</code></div>
            <div>Environment: <code className="font-mono">{health?.env || "–"}</code></div>
            <div>Database: <code className="font-mono">{db?.db_name || "–"}</code></div>
            <div className="break-all">Host: <code className="font-mono">{db?.host || "–"}</code></div>
            <div>Upload Cap: <code className="font-mono">{health ? `${(health.max_upload_bytes / 1048576).toFixed(1)} MB` : "–"}</code></div>
            {db?.error && <div className="text-rose-500 pt-1">{db.error}</div>}
          </div>
        )}

        <a
          href="/docs"
          target="_blank"
          rel="noreferrer"
          onClick={onQuickDocs}
          className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-md surface-subtle text-[11px] font-semibold hover:opacity-85"
        >
          API Docs
        </a>

        <button
          type="button"
          onClick={onToggleTheme}
          title="Toggle light/dark theme"
          className="w-8 h-8 rounded-md surface-subtle flex items-center justify-center hover:opacity-80"
        >
          {dark ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </div>
    </header>
  );
}
