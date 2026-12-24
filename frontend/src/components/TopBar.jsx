import React, { useState } from "react";
import { Database, Moon, Settings, Sun } from "lucide-react";

/** Exact ThresholdFit TopBar: bold title left; DB pill + amber theme toggle + Settings popover right. */
export function TopBar({ health, dark, onToggleTheme, activeTabLabel, profileLabel }) {
  const [open, setOpen] = useState(false);
  const db = health?.db;
  const connected = db?.connected;
  const dbText = !health
    ? "Checking…"
    : connected
    ? `${db.mode === "atlas" ? "Atlas" : "Local"} · ${db.ping_ms ?? "–"} ms`
    : "DB Offline";

  return (
    <header className="sticky top-0 z-20 h-16 border-b border-[var(--border-color)] bg-[var(--bg-app)]/95 backdrop-blur px-5 md:px-7 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="text-lg md:text-xl font-bold tracking-tight text-[var(--text-primary)] truncate">
          {activeTabLabel}
        </h1>
      </div>

      <div className="flex items-center gap-2.5 shrink-0 relative">
        {profileLabel && (
          <span className="hidden xl:inline-flex items-center px-3 py-1.5 rounded-xl surface-subtle text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap">
            {profileLabel}
          </span>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap ${
            connected
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
          }`}
        >
          <span className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-400" : "bg-amber-400"}`} />
          <Database size={13} />
          <span>{dbText}</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          title="Toggle light/dark theme"
          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition ${
            dark
              ? "border-amber-500/50 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
              : "border-[var(--border-color)] bg-[var(--bg-surface)] text-indigo-600 hover:opacity-80"
          }`}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          title="Engine & database settings"
          className="w-9 h-9 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center hover:opacity-80"
        >
          <Settings size={16} />
        </button>

        {open && (
          <div className="absolute right-0 top-12 w-72 card p-4 text-xs space-y-1.5 shadow-xl z-30">
            <div className="font-semibold text-sm text-[var(--text-primary)]">Engine &amp; DB Details</div>
            <div>Solver Version: <code className="font-mono">{health?.solver_version || "–"}</code></div>
            <div>Environment: <code className="font-mono">{health?.env || "–"}</code></div>
            <div>Database: <code className="font-mono">{db?.db_name || "–"}</code></div>
            <div className="break-all">Host: <code className="font-mono">{db?.host || "–"}</code></div>
            <div>Upload Cap: <code className="font-mono">{health ? `${(health.max_upload_bytes / 1048576).toFixed(1)} MB` : "–"}</code></div>
            {db?.error && <div className="text-rose-500 pt-1">{db.error}</div>}
          </div>
        )}
      </div>
    </header>
  );
}
