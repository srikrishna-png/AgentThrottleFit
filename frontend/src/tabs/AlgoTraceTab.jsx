import React, { useEffect, useState } from "react";
import { Cpu, Layers, Pause, Play, RotateCcw, SkipBack, SkipForward, Zap } from "lucide-react";

const MODE_CARDS = [
  { id: "mode_a", title: "MODE A", sub: "Min AES (floor-mid)", icon: Cpu, activeCls: "border-cyan-400/70 bg-cyan-500/12 text-cyan-300 glow-cyan" },
  { id: "mode_b", title: "MODE B", sub: "Max Ceil (ceil-mid)", icon: Layers, activeCls: "border-violet-400/70 bg-violet-500/12 text-violet-300 glow-indigo" },
  { id: "mode_c", title: "MODE C", sub: "Min Quota Q_min", icon: Zap, activeCls: "border-emerald-400/70 bg-emerald-500/12 text-emerald-300" },
];

/** Image 2 (AlgoViz)-inspired glowing binary-search simulator engine. */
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
      <div className="card algoviz-grid p-12 text-center text-sm text-[var(--text-secondary)]">
        Run an optimization on <strong>Optimizer</strong> first to visualize its live binary-search simulator engine.
      </div>
    );
  }

  const cur = trace[stepIdx];
  const fullLo = modeObj?.search?.lo ?? 0;
  const fullHi = Math.max(fullLo + 1, modeObj?.search?.hi ?? 1);
  const toPct = (v) => `${Math.max(4, Math.min(96, ((v - fullLo) / (fullHi - fullLo)) * 88 + 6))}%`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left AlgoViz ENGINE STATE panel */}
      <aside className="card p-4 lg:col-span-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            ENGINE_STATE
          </span>
          <span className="inline-flex rounded-lg surface-subtle p-0.5 text-[10px] font-mono font-bold">
            <button type="button" onClick={() => setPlaying(true)} className={`px-2 py-1 rounded ${playing ? "tf-gradient text-white" : "text-[var(--text-secondary)]"}`}>
              AUTO
            </button>
            <button type="button" onClick={() => setPlaying(false)} className={`px-2 py-1 rounded ${!playing ? "bg-slate-600/40 text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}>
              MANUAL
            </button>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={() => setStepIdx((i) => Math.max(0, i - 1))} className="py-2 rounded-lg surface-subtle flex items-center justify-center gap-1 text-xs font-mono hover:opacity-85">
            <SkipBack size={13} /> PREV
          </button>
          <button type="button" onClick={() => setPlaying((p) => !p)} className="py-2 rounded-lg tf-gradient text-white flex items-center justify-center gap-1 text-xs font-mono font-bold">
            {playing ? <Pause size={13} /> : <Play size={13} />} {playing ? "PAUSE" : "PLAY"}
          </button>
          <button type="button" onClick={() => setStepIdx((i) => Math.min(Math.max(0, trace.length - 1), i + 1))} className="py-2 rounded-lg surface-subtle flex items-center justify-center gap-1 text-xs font-mono hover:opacity-85">
            NEXT <SkipForward size={13} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <button type="button" onClick={() => { setPlaying(false); setStepIdx(0); }} className="px-3 py-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-400 font-mono text-[11px] font-bold inline-flex items-center gap-1">
            <RotateCcw size={12} /> RESET
          </button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="tf-input px-2.5 py-1.5 text-xs font-mono">
            {[0.5, 1, 2, 5].map((s) => <option key={s} value={s}>{s}× speed</option>)}
          </select>
        </div>

        <div className="pt-2 border-t border-[var(--border-color)] space-y-2">
          <div className="text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            SEARCH_ENGINE
          </div>
          <div className="grid grid-cols-1 gap-2">
            {MODE_CARDS.map(({ id, title, sub, icon: Icon, activeCls }) => {
              const active = selectedMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedMode(id)}
                  className={`p-3 rounded-xl border text-left flex items-center gap-3 transition ${
                    active ? activeCls : "surface-subtle text-[var(--text-secondary)] hover:opacity-90"
                  }`}
                >
                  <Icon size={17} />
                  <div>
                    <div className="text-xs font-mono font-bold tracking-wider">{title}</div>
                    <div className="text-[11px] opacity-80">{sub}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {cert && (
          <div className={`rounded-xl border p-3 text-xs space-y-1 ${cert.verified ? "border-emerald-500/35 bg-emerald-500/10" : "border-rose-500/35 bg-rose-500/10"}`}>
            <div className="font-mono text-[11px] font-bold uppercase text-emerald-400">
              {cert.verified ? "✓ BOUNDARY_CERT_VERIFIED" : "UNVERIFIED"}
            </div>
            <div className="text-[var(--text-secondary)] leading-snug">{cert.reason}</div>
          </div>
        )}
      </aside>

      {/* Right AlgoViz Glowing Search-Range Canvas */}
      <div className="lg:col-span-8 space-y-4 min-w-0">
        {!modeObj?.search || trace.length === 0 ? (
          <div className="card algoviz-grid p-10 text-center text-sm text-[var(--text-secondary)]">
            {modeObj?.method === "upward_grid_scan"
              ? "Mode C switched to upward grid scan on this multi-request trace (binary search disabled due to dynamic interleaving)."
              : "No binary search trace recorded for this mode on the current run."}
          </div>
        ) : (
          <>
            <div className="card algoviz-grid p-6 space-y-6 relative overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-cyan-400">
                  STEP {stepIdx + 1} / {trace.length} · Space / ← / → / R
                </div>
                {cert?.verified && (
                  <span className="px-2.5 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 text-[10px] font-mono font-bold">
                    OPTIMAL_BOUND_FOUND: {cert.optimal_value?.toLocaleString()}
                  </span>
                )}
              </div>

              {/* Glowing node-and-beam visualization */}
              {cur && (
                <div className="relative h-28 flex items-center">
                  {/* Base axis */}
                  <div className="absolute left-[6%] right-[6%] h-1 rounded-full bg-slate-600/30" />
                  {/* Active remaining search beam */}
                  <div
                    className="absolute h-2 rounded-full bg-gradient-to-r from-violet-500 via-indigo-400 to-cyan-400 glow-cyan transition-all duration-300"
                    style={{ left: toPct(cur.lo), width: `max(6px, calc(${toPct(cur.hi)} - ${toPct(cur.lo)}))` }}
                  />
                  {/* LO node */}
                  <div style={{ left: toPct(cur.lo) }} className="absolute -translate-x-1/2 -top-1 flex flex-col items-center transition-all duration-300">
                    <span className="text-[10px] font-mono text-violet-300 mb-1">LO {cur.lo.toLocaleString()}</span>
                    <div className="w-8 h-8 rounded-full border-2 border-violet-400 bg-[#0d1424] text-violet-300 flex items-center justify-center text-[10px] font-mono font-bold glow-indigo">
                      L
                    </div>
                  </div>
                  {/* MID node */}
                  <div style={{ left: toPct(cur.mid) }} className="absolute -translate-x-1/2 bottom-0 flex flex-col items-center transition-all duration-300">
                    <div className={`w-10 h-10 rounded-full border-2 flex items-center justify-center text-[10px] font-mono font-bold bg-[#0d1424] ${cur.feasible ? "border-cyan-400 text-cyan-300 glow-cyan" : "border-amber-400 text-amber-300"}`}>
                      M
                    </div>
                    <span className={`text-[10px] font-mono font-bold mt-1 ${cur.feasible ? "text-cyan-300" : "text-amber-300"}`}>
                      {cur.mid.toLocaleString()} ({cur.feasible ? "T" : "F"})
                    </span>
                  </div>
                  {/* HI node */}
                  <div style={{ left: toPct(cur.hi) }} className="absolute -translate-x-1/2 -top-1 flex flex-col items-center transition-all duration-300">
                    <span className="text-[10px] font-mono text-cyan-300 mb-1">HI {cur.hi.toLocaleString()}</span>
                    <div className="w-8 h-8 rounded-full border-2 border-cyan-400 bg-[#0d1424] text-cyan-300 flex items-center justify-center text-[10px] font-mono font-bold glow-cyan">
                      H
                    </div>
                  </div>
                </div>
              )}

              {/* Legend + Race Stats */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-color)]/60 text-[11px] font-mono">
                <div className="flex items-center gap-4">
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> INFEASIBLE</span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-violet-400" /> ACTIVE RANGE</span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-cyan-400" /> FEASIBLE</span>
                </div>
                {comp && (
                  <span className="text-emerald-400 font-bold">
                    {comp.optimized_calls} vs {comp.naive_calls}{comp.naive_extrapolated ? "*" : ""} probes ({comp.check_speedup_x}×)
                  </span>
                )}
              </div>
            </div>

            <div className="card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="surface-subtle text-left font-mono text-[10px] uppercase">
                    <tr>
                      <th className="p-2.5">#</th>
                      <th className="p-2.5 text-right">LO</th>
                      <th className="p-2.5 text-right">MID</th>
                      <th className="p-2.5 text-right">HI</th>
                      <th className="p-2.5">Feasible</th>
                      <th className="p-2.5 text-right">Eliminated</th>
                      <th className="p-2.5 text-right">Check ms</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-color)] tabular-nums font-mono">
                    {trace.map((t, idx) => (
                      <tr
                        key={t.step}
                        onClick={() => setStepIdx(idx)}
                        className={`cursor-pointer ${idx === stepIdx ? "bg-indigo-500/18 font-bold" : "hover:bg-[var(--bg-subtle)]"}`}
                      >
                        <td className="p-2.5">{t.step}</td>
                        <td className="p-2.5 text-right">{t.lo.toLocaleString()}</td>
                        <td className="p-2.5 text-right text-cyan-400">{t.mid.toLocaleString()}</td>
                        <td className="p-2.5 text-right">{t.hi.toLocaleString()}</td>
                        <td className={`p-2.5 ${t.feasible ? "text-emerald-400" : "text-amber-400"}`}>{t.feasible ? "TRUE" : "FALSE"}</td>
                        <td className="p-2.5 text-right">{t.eliminated_count.toLocaleString()}</td>
                        <td className="p-2.5 text-right">{t.check_ms}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
