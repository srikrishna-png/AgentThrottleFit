import React, { useEffect, useState } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";

export default function AlgoTraceTab({ lastPlan }) {
  const [selectedMode, setSelectedMode] = useState("mode_a");
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  const modeObj =
    selectedMode === "mode_a"
      ? lastPlan?.mode_a
      : selectedMode === "mode_b"
      ? lastPlan?.mode_b
      : lastPlan?.mode_c;
  const trace = modeObj?.search?.trace || [];
  const cert = modeObj?.search?.certificate;
  const comp = modeObj?.comparison;

  useEffect(() => {
    setStepIdx(0);
    setPlaying(false);
  }, [selectedMode, lastPlan]);

  useEffect(() => {
    if (!playing || trace.length === 0) return;
    const id = setInterval(() => {
      setStepIdx((i) => {
        if (i + 1 >= trace.length) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, Math.max(150, 900 / speed));
    return () => clearInterval(id);
  }, [playing, speed, trace.length]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.code === "ArrowRight") setStepIdx((i) => Math.min(trace.length - 1, i + 1));
      else if (e.code === "ArrowLeft") setStepIdx((i) => Math.max(0, i - 1));
      else if (e.key.toLowerCase() === "r") setStepIdx(0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [trace.length]);

  if (!lastPlan) {
    return (
      <div className="card p-8 text-center text-sm text-[var(--text-secondary)]">
        Run a plan on <strong>Safe Range Planner</strong> first to step through its search trace and boundary certificates.
      </div>
    );
  }

  const cur = trace[stepIdx];
  const fullLo = modeObj?.search?.lo ?? 0;
  const fullHi = Math.max(fullLo + 1, modeObj?.search?.hi ?? 1);
  const toPct = (v) => `${Math.max(0, Math.min(100, ((v - fullLo) / (fullHi - fullLo)) * 100))}%`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Algorithm Trace &amp; Race</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Time-travel debugger (<code>Space</code> play/pause · <code>←/→</code> step · <code>R</code> reset)
          </p>
        </div>
        <div className="flex gap-2">
          {["mode_a", "mode_b", "mode_c"].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSelectedMode(m)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                selectedMode === m ? "tf-gradient text-white border-transparent" : "surface-subtle"
              }`}
            >
              {m === "mode_a" ? "Mode A (min)" : m === "mode_b" ? "Mode B (max)" : "Mode C (quota)"}
            </button>
          ))}
        </div>
      </div>

      {!modeObj?.search || trace.length === 0 ? (
        <div className="card p-5 text-sm text-[var(--text-secondary)]">
          {modeObj?.method === "upward_grid_scan"
            ? "Mode C used upward grid scan on this multi-request trace (binary search intentionally disabled to avoid non-monotonic order swaps)."
            : "No binary search trace available for this mode on the current run."}
        </div>
      ) : (
        <>
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setStepIdx((i) => Math.max(0, i - 1))} className="p-2 rounded-lg surface-subtle"><SkipBack size={15} /></button>
              <button type="button" onClick={() => setPlaying((p) => !p)} className="px-3.5 py-2 rounded-xl tf-gradient text-white text-xs font-semibold inline-flex items-center gap-1.5">
                {playing ? <Pause size={14} /> : <Play size={14} />}
                {playing ? "Pause" : "Play"}
              </button>
              <button type="button" onClick={() => setStepIdx((i) => Math.min(trace.length - 1, i + 1))} className="p-2 rounded-lg surface-subtle"><SkipForward size={15} /></button>
              <button type="button" onClick={() => setStepIdx(0)} className="p-2 rounded-lg surface-subtle"><RotateCcw size={15} /></button>
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="rounded-lg surface-subtle px-2 py-1.5 text-xs">
                {[0.5, 1, 2, 5].map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
              <span className="ml-auto text-xs text-[var(--text-secondary)] tabular-nums">
                Step {stepIdx + 1} / {trace.length}
              </span>
            </div>

            {cur && (
              <div className="space-y-2">
                <div className="relative h-9 rounded-lg surface-subtle overflow-hidden">
                  <div
                    className="absolute top-0 bottom-0 bg-blue-500/25 border-x-2 border-blue-600"
                    style={{ left: toPct(cur.lo), width: `max(4px, calc(${toPct(cur.hi)} - ${toPct(cur.lo)}))` }}
                  />
                  <div
                    className={`absolute top-0 bottom-0 w-1.5 ${cur.feasible ? "bg-emerald-500" : "bg-rose-500"}`}
                    style={{ left: toPct(cur.mid) }}
                  />
                </div>
                <div className="flex flex-wrap gap-4 text-xs tabular-nums">
                  <span>LO = <strong>{cur.lo.toLocaleString()}</strong></span>
                  <span>MID = <strong>{cur.mid.toLocaleString()}</strong></span>
                  <span>HI = <strong>{cur.hi.toLocaleString()}</strong></span>
                  <span className={cur.feasible ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-rose-600 dark:text-rose-400 font-semibold"}>
                    {cur.feasible ? "FEASIBLE" : "INFEASIBLE"}
                  </span>
                  <span className="text-[var(--text-secondary)]">Eliminated: {cur.eliminated_count.toLocaleString()} · {cur.check_ms} ms</span>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {cert && (
              <div className="card p-5 space-y-1.5 text-sm">
                <div className="font-semibold">Boundary Certificate ({cert.direction})</div>
                <div className={`text-xs font-semibold ${cert.verified ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600"}`}>
                  {cert.verified ? "VERIFIED EXACT BOUNDARY" : "UNVERIFIED"}
                </div>
                <div className="text-xs text-[var(--text-secondary)]">{cert.reason}</div>
              </div>
            )}
            {comp && (
              <div className="card p-5 space-y-1.5 text-sm">
                <div className="font-semibold">Race Comparison ({comp.optimized_algorithm} vs Linear)</div>
                <div className="text-xs tabular-nums">
                  <strong>{comp.optimized_calls}</strong> vs <strong>{comp.naive_calls}</strong>{comp.naive_extrapolated ? "*" : ""} probes ·{" "}
                  <strong>{comp.check_speedup_x}×</strong> ({comp.check_reduction_pct}% cut)
                </div>
                <div className="text-xs text-[var(--text-secondary)]">{comp.note}</div>
              </div>
            )}
          </div>

          <div className="card overflow-hidden">
            <table className="w-full text-xs">
              <thead className="surface-subtle text-left">
                <tr>
                  <th className="p-2.5">#</th>
                  <th className="p-2.5 text-right">LO</th>
                  <th className="p-2.5 text-right">MID</th>
                  <th className="p-2.5 text-right">HI</th>
                  <th className="p-2.5">Feasible?</th>
                  <th className="p-2.5 text-right">Eliminated</th>
                  <th className="p-2.5 text-right">Check (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)] tabular-nums">
                {trace.map((t, idx) => (
                  <tr
                    key={t.step}
                    onClick={() => setStepIdx(idx)}
                    className={`cursor-pointer ${idx === stepIdx ? "bg-blue-500/12 font-semibold" : "hover:bg-[var(--bg-subtle)]"}`}
                  >
                    <td className="p-2.5">{t.step}</td>
                    <td className="p-2.5 text-right">{t.lo.toLocaleString()}</td>
                    <td className="p-2.5 text-right">{t.mid.toLocaleString()}</td>
                    <td className="p-2.5 text-right">{t.hi.toLocaleString()}</td>
                    <td className={`p-2.5 ${t.feasible ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                      {t.feasible ? "TRUE" : "FALSE"}
                    </td>
                    <td className="p-2.5 text-right">{t.eliminated_count.toLocaleString()}</td>
                    <td className="p-2.5 text-right">{t.check_ms}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
