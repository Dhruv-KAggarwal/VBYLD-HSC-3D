/** What the pipeline is doing now, what is left, and the log for the curious. */

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, CircleAlert } from 'lucide-react';
import { STAGE_NAMES } from '../options.js';
import { formatDuration } from './ui.jsx';

const clock = (at) => (at ? new Date(at).toLocaleTimeString(undefined, { hour12: false }) : '');
const nameOf = (stage) => STAGE_NAMES[stage.key] || stage.label;

export function EngineLog({ log, onClear, className = '' }) {
  const [raw, setRaw] = useState(false);
  const [follow, setFollow] = useState(true);
  const box = useRef(null);
  const lines = raw ? log : log.filter((entry) => entry.kind !== 'engine');
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines.length, follow]);
  const tone = { error: 'text-danger', warn: 'text-warn', ok: 'text-good', engine: 'text-muted' };
  return (
    <div className={`flex flex-col min-h-0 ${className}`}>
      <div
        ref={box}
        className="flex-1 overflow-y-auto rounded-lg bg-sunken px-3 py-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
      >
        {!lines.length && <p className="log-line text-muted">Nothing logged yet.</p>}
        {lines.map((entry) => (
          <p key={entry.seq ?? `${entry.at}-${entry.text}`} className={`log-line whitespace-pre-wrap break-words ${tone[entry.kind] || 'text-ink-soft'}`}>
            <span className="text-muted">{clock(entry.at)} </span>{entry.text}
          </p>
        ))}
      </div>
      <div className="flex items-center gap-4 mt-2 kicker">
        <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} />Show raw engine output</label>
        {!follow && <button type="button" className="text-accent-ink cursor-pointer" onClick={() => setFollow(true)}>Jump to newest</button>}
        <button type="button" className="ml-auto cursor-pointer hover:text-ink" onClick={onClear}>Clear</button>
      </div>
    </div>
  );
}

export function BuildProgress({ job, log, onClearLog, onCancel, telemetry }) {
  const [details, setDetails] = useState(false);
  const progress = Math.max(0, Math.min(100, Number(job?.progress) || 0));
  const stages = (job?.stages || []).filter((s) => s.status !== 'skipped');
  const failed = job?.status === 'error';
  const queued = !failed && !stages.some((s) => s.status === 'active' || s.status === 'complete');
  const now = stages.find((s) => s.status === 'active');
  const idle = failed ? 0 : (job?.idleMs ?? 0);
  return (
    <div className="absolute inset-0 overflow-y-auto bg-canvas z-20">
      <div className="max-w-[860px] mx-auto px-6 py-10">
        <p className="text-muted truncate">{job?.fileName}</p>
        <h1 className="text-[1.75rem] font-semibold leading-tight mt-1">
          {failed ? (job.cancelled ? 'Cancelled' : 'This model could not be finished') : queued ? 'Waiting to start' : now ? nameOf(now) : job?.stage || 'Starting'}
        </h1>

        {failed ? (
          <div className="panel mt-5 p-4 flex gap-3 border-danger/40 bg-danger-soft text-danger" role="alert">
            <CircleAlert size={20} className="shrink-0 mt-0.5" /><p className="max-w-[70ch] break-words">{job.error}</p>
          </div>
        ) : (
          <>
            <div className="flex items-end justify-between mt-6 mb-2">
              <span className="text-[2.75rem] font-semibold leading-none tabular-nums" style={{ fontStretch: '115%' }}>{progress.toFixed(0)}%</span>
              <span className="text-right text-ink-soft">
                {job?.etaMs > 0 && <span className="block">About {formatDuration(job.etaMs / 1000)} left</span>}
                {job?.elapsedMs > 0 && <span className="kicker">{formatDuration(job.elapsedMs / 1000)} so far</span>}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-line overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Overall progress">
              <div className="h-full bg-accent rounded-full transition-[width] duration-500 working" style={{ width: `${Math.max(1.5, progress)}%` }} />
            </div>
            {idle > 120000 && (
              <p className={`mt-3 text-[13px] ${idle > 600000 ? 'text-danger' : 'text-warn'}`}>
                {idle > 600000
                  ? `Nothing has been reported for ${formatDuration(idle / 1000)}. This step may be stuck. Check the log, or cancel.`
                  : `Quiet for ${formatDuration(idle / 1000)}. That is normal while cameras are being solved or the texture is packed.`}
              </p>
            )}
          </>
        )}

        <ol className="panel mt-7 divide-y divide-line">
          {stages.map((stage) => {
            const done = stage.status === 'complete';
            const active = !failed && stage.status === 'active';
            const pct = Math.max(0, Math.min(100, Number(stage.progress) || 0));
            return (
              <li key={stage.key} className={`flex items-center gap-3 px-4 py-2.5 ${done || active ? '' : 'text-muted'}`} title={stage.detail || undefined}>
                <span className={`w-5 h-5 rounded-full grid place-items-center shrink-0 ${done ? 'bg-good text-white' : active ? 'border-2 border-accent' : 'border-2 border-line'}`}>
                  {done && <Check size={13} strokeWidth={3} />}
                </span>
                <span className={active ? 'font-semibold' : ''}>{nameOf(stage)}</span>
                {active && <span className="flex-1 max-w-[220px] ml-auto h-1.5 rounded-full bg-line overflow-hidden"><span className="block h-full bg-accent" style={{ width: `${pct}%` }} /></span>}
                <span className={`kicker w-16 text-right ${active ? '' : 'ml-auto'}`}>{done ? (stage.durationMs > 0 ? formatDuration(stage.durationMs / 1000) : '') : active ? `${pct.toFixed(0)}%` : ''}</span>
              </li>
            );
          })}
        </ol>

        <div className="flex items-center gap-2 mt-5">
          <button type="button" className="btn" aria-expanded={details} onClick={() => setDetails(!details)}>
            <ChevronDown size={15} className={`transition-transform ${details ? 'rotate-180' : ''}`} />{details ? 'Hide the log' : 'Show the log'}
          </button>
          {!failed && <button type="button" className="btn btn-danger" onClick={onCancel}>Cancel</button>}
          {!failed && telemetry?.gpu?.utilisationPercent != null && (
            <span className="kicker ml-auto text-right">
              Graphics card {telemetry.gpu.utilisationPercent}%, {((telemetry.gpu.memoryUsedMb || 0) / 1024).toFixed(1)} of {((telemetry.gpu.memoryTotalMb || 0) / 1024).toFixed(0)} GB, {telemetry.gpu.temperatureC}°C
            </span>
          )}
        </div>
        {details && <EngineLog log={log} onClear={onClearLog} className="h-72 mt-4 rise" />}
        {!failed && <p className="kicker mt-6 max-w-[70ch]">You can minimise Skyforge while it works. The model opens here as soon as its surface is ready, before the last steps finish.</p>}
      </div>
    </div>
  );
}
