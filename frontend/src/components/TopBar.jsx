import React, { useState } from "react";
import { Cpu, Database, Moon, Sun } from "lucide-react";

export function TopBar({ health, dark, onToggleTheme }) {
  const [open, setOpen] = useState(false);
  const db = health?.db;
  const connected = db?.connected;
  const shortLabel = !health
    ? "Connecting…"
    : connected
    ? `${db.mode === "atlas" ? "Atlas" : "MongoDB"} · ${db.ping_ms ?? "–"} ms`
    : db?.mode === "unconfigured"
    ? "DB unconfigured"
    : "DB offline";

  return (
    <header className="sticky top-0 z-20 border-b border-[var(--border-color)] bg-[var(--bg-surface)]/95 backdrop-blur px-4 md:px-6 h-14 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
          <Cpu size={18} />
        </div>
        <div className="min-w-0">
          <div className="font-bold text-sm md:text-base tracking-tight truncate">AgentThrottleFit</div>
          <div className="hidden sm:block text-[11px] text-[var(--text-secondary)] truncate">
            AI-Agent Safe Concurrency &amp; Quota Optimizer · AES Unit
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium whitespace-nowrap ${
            connected
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          }`}
        >
          <Database size={13} />
          <span>{shortLabel}</span>
        </button>

        {open && (
          <div className="absolute right-10 top-10 w-72 card p-3 text-xs space-y-1.5 shadow-lg z-30">
            <div className="font-semibold text-[var(--text-primary)]">Backend &amp; Database Status</div>
            <div>Solver Version: <code className="font-mono">{health?.solver_version || "–"}</code></div>
            <div>Environment: <code className="font-mono">{health?.env || "–"}</code></div>
            <div>Database: <code className="font-mono">{db?.db_name || "–"}</code></div>
            <div className="break-all">Host: <code className="font-mono">{db?.host || "–"}</code></div>
            <div>Upload Cap: <code className="font-mono">{health ? `${(health.max_upload_bytes / 1048576).toFixed(1)} MB` : "–"}</code></div>
            {db?.error && <div className="text-rose-500 pt-1">{db.error}</div>}
          </div>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          title="Toggle light/dark theme"
          className="w-8 h-8 rounded-lg surface-subtle flex items-center justify-center hover:opacity-80"
        >
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </div>
    </header>
  );
}
