/** Everything needed to start a model, top to bottom in the order it is asked. */

import { useState } from 'react';
import {
  Box, Building2, ChevronDown, Film, Plane, Plus, Sofa, Upload, UserRound, X,
} from 'lucide-react';
import { CAPTURES, COMPUTER, QUALITY } from '../options.js';
import { MultiVideoUpload } from './MultiVideoUpload.jsx';
import { RepairSettings } from './MeshRepairPanel.jsx';
import { SubjectPicker } from './SubjectPicker.jsx';
import { OneSide } from './OneSide.jsx';
import { Collapsible, Notice, Toggle, formatBytes } from './ui.jsx';

const ICONS = { object: Box, person: UserRound, drone: Plane, building: Building2, indoor: Sofa };

function Step({ title, note, children }) {
  return (
    <section className="py-7 border-b border-line last:border-0 first-of-type:pt-0">
      <h2 className="text-lg font-semibold">{title}</h2>
      {note && <p className="text-muted mt-0.5 mb-4 max-w-[70ch]">{note}</p>}
      {!note && <div className="h-4" />}
      {children}
    </section>
  );
}

export function NewModel({
  options, setOptions, file, onFile, multi, onMulti, session, onSession, onPending, incoming, onIncomingTaken,
  health, readiness, blocked, canStart, busy, error, onStart, onUndecodable, preparing, gpu, onGpu,
}) {
  const [dragging, setDragging] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const set = (changes) => setOptions((o) => ({ ...o, ...changes }));
  const capture = CAPTURES.find((c) => c.id === options.capture);
  const drone = capture.id === 'drone';
  const subject = capture.id === 'person' ? 'person' : 'object';
  const hasVideo = multi ? Boolean(session?.videos?.length) : Boolean(file);
  const wantsPick = capture.pick || options.onlyOne;
  const canPick = health?.outline !== false;
  const remote = options.runOn === 'remote' && Boolean(gpu?.use);

  const take = (files) => {
    const list = [...(files || [])];
    if (!list.length) return;
    if (list.length === 1 && !multi) onFile(list[0]);
    else onMulti(list);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1180px] mx-auto px-6 py-8 grid grid-cols-[minmax(0,1fr)_300px] gap-10 max-lg:grid-cols-1">
        <div>
          <h1 className="text-[1.75rem] font-semibold leading-tight mb-6">New model</h1>

          <Step title="What do you want in 3D?">
            <div className="grid grid-cols-5 gap-2.5 max-md:grid-cols-2" role="radiogroup" aria-label="What to make">
              {CAPTURES.map((c) => {
                const Icon = ICONS[c.id];
                const on = options.capture === c.id;
                return (
                  <button
                    key={c.id} type="button" role="radio" aria-checked={on} disabled={busy}
                    onClick={() => set({ capture: c.id, subjectHeight: '', pick: null, onlyOne: false, oneSide: false })}
                    className={`flex flex-col items-start rounded-[10px] border p-3.5 text-left cursor-pointer transition-colors ${on ? 'border-accent bg-accent-soft' : 'border-line bg-panel hover:border-line-strong'}`}
                  >
                    <Icon size={22} strokeWidth={1.6} className={on ? 'text-accent-ink' : 'text-ink-soft'} aria-hidden="true" />
                    <span className="block font-semibold mt-3 leading-snug">{c.title}</span>
                    <span className="kicker block mt-0.5">{c.short}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-ink-soft mt-3">{capture.tip}</p>
          </Step>

          <Step title="Add the video" note={multi ? null : `One clip, or several of the same place or thing. ${remote ? 'It will be sent to the PC you connected.' : `Nothing leaves this ${COMPUTER}.`}`}>
            {multi ? (
              <MultiVideoUpload
                session={session} onSession={onSession} onPending={onPending} disabled={busy}
                quality={{ Rapid: 'fast', Balanced: 'balanced', Detailed: 'detailed' }[options.quality]}
                frames={options.frames} incoming={incoming} onIncomingTaken={onIncomingTaken}
              />
            ) : file ? (
              <div className="panel flex items-center gap-3 p-3">
                <span className="w-10 h-10 rounded-lg bg-sunken grid place-items-center shrink-0"><Film size={19} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium truncate">{file.name}</span>
                  <span className="kicker">{preparing != null ? `Preparing this format, ${Math.round(preparing * 100)}%` : formatBytes(file.size)}</span>
                </span>
                <label className={`btn ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
                  <Plus size={15} />Add another
                  <input type="file" multiple accept="video/*,.mkv,.avi,.mov,.mts,.m2ts" className="hidden" onChange={(e) => onMulti([file, ...e.target.files])} />
                </label>
                <button type="button" className="btn btn-quiet px-2" onClick={() => onFile(null)} disabled={busy} aria-label="Remove this video"><X size={17} /></button>
              </div>
            ) : (
              <label
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); take(e.dataTransfer.files); }}
                className={`block rounded-[10px] border-2 border-dashed px-6 py-12 text-center cursor-pointer transition-colors ${dragging ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-accent bg-panel'}`}
              >
                <Upload size={26} strokeWidth={1.5} className="mx-auto text-accent-ink" />
                <span className="block font-semibold mt-3">Drop a video here, or click to choose</span>
                <span className="kicker">MP4, MOV, MKV and most other formats</span>
                <input type="file" multiple accept="video/*,.mkv,.avi,.mov,.mts,.m2ts" className="hidden" onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
              </label>
            )}
          </Step>

          {hasVideo && canPick && (
            <Step
              title={capture.pick ? `Which ${subject}?` : 'The whole scene, or one thing in it?'}
              note={capture.pick ? `Pause on a clear view and click the ${subject}. Everything else is left out of the model.` : null}
            >
              {!capture.pick && (
                <div className="mb-4">
                  <Toggle checked={Boolean(options.onlyOne)} disabled={busy} onChange={(v) => set({ onlyOne: v, pick: null })} label="Make only one thing from this video" note="For example a single building. Leave off to keep the whole scene." />
                </div>
              )}
              {wantsPick && (
                <SubjectPicker
                  file={multi ? null : file} session={multi || preparing === 1 ? session : null} value={options.pick} disabled={busy}
                  subject={capture.pick ? subject : 'thing you want'} onChange={(pick) => set({ pick })} onUndecodable={onUndecodable}
                />
              )}
              {capture.pick && <OneSide value={options.oneSide} onChange={(oneSide) => set({ oneSide })} subject={subject} remote={remote} disabled={busy} />}
            </Step>
          )}

          <Step title="How much detail?">
            <div className="grid grid-cols-3 gap-2.5 max-md:grid-cols-1" role="radiogroup" aria-label="Detail">
              {QUALITY.map((q) => {
                const on = options.quality === q.id;
                return (
                  <button
                    key={q.id} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => set({ quality: q.id })}
                    className={`rounded-[10px] border p-3.5 text-left cursor-pointer transition-colors ${on ? 'border-accent bg-accent-soft' : 'border-line bg-panel hover:border-line-strong'}`}
                  >
                    <span className="font-semibold">{q.title}</span>
                    <span className="kicker block mt-0.5">{q.note}</span>
                  </button>
                );
              })}
            </div>
          </Step>

          {drone && !options.pick && health?.aiFill && (
            <Step title="Fill gaps with AI?" note="Some places are in the video but cannot be measured: plain ground, glass, trees, anything filmed in passing.">
              <Toggle
                checked={options.aiFill} disabled={busy} onChange={(v) => set({ aiFill: v })} label="Let AI fill those gaps"
                note="It estimates their shape and colours them from your video. The measured model is kept separately, and you can turn this on or off later. Good for looking at, not for measuring."
              />
            </Step>
          )}

          <Step title="Where should it be built?">
            <div className="grid grid-cols-2 gap-2.5 max-md:grid-cols-1" role="radiogroup" aria-label="Where to build">
              {[
                ['here', `This ${COMPUTER}`, health?.gpuName || (health?.mac ? `${health.hardware?.cpuModel || 'Processor'}, slower than an NVIDIA card` : 'No NVIDIA card found')],
                ['remote', 'A rented GPU', gpu?.use ? `${gpu.use.name}, ${gpu.use.address}` : 'Connect one from any company'],
              ].map(([id, title, note]) => {
                const on = remote ? id === 'remote' : id === 'here';
                return (
                  <button
                    key={id} type="button" role="radio" aria-checked={on} disabled={busy}
                    onClick={() => (id === 'remote' && !gpu?.use ? onGpu() : set({ runOn: id }))}
                    className={`rounded-[10px] border p-3.5 text-left cursor-pointer transition-colors ${on ? 'border-accent bg-accent-soft' : 'border-line bg-panel hover:border-line-strong'}`}
                  >
                    <span className="font-semibold">{title}</span>
                    <span className="kicker block mt-0.5">{note}</span>
                  </button>
                );
              })}
            </div>
            {gpu?.use && <button type="button" className="btn btn-quiet -ml-3 mt-2 text-ink-soft" onClick={onGpu}>Change the rented GPU</button>}
          </Step>

          <Step title="Real size" note={drone ? 'Video has no scale of its own. Your flight height above the ground sets it, so measurements are only as good as this number.' : 'Optional. Without it the model looks right, but its measurements are only relative.'}>
            <label className="flex items-center gap-3 max-w-[420px]">
              <span className="shrink-0">{drone ? `Flight height${multi ? ' for all videos' : ''}` : capture.height}</span>
              <span className="relative flex-1">
                {drone
                  ? <input type="number" min="1" max="2000" className="field pr-16" disabled={busy} value={options.altitude} onChange={(e) => set({ altitude: Number(e.target.value) })} />
                  : <input type="number" min="0.01" max="1000" step="0.01" placeholder="Not known" className="field pr-16" disabled={busy} value={options.subjectHeight} onChange={(e) => set({ subjectHeight: e.target.value })} />}
                <span className="kicker absolute right-3 top-1/2 -translate-y-1/2">metres</span>
              </span>
            </label>
          </Step>

          <section className="py-5">
            <button type="button" className="btn btn-quiet -ml-3 text-ink-soft" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
              <ChevronDown size={16} className={`transition-transform ${advanced ? 'rotate-180' : ''}`} />More settings
            </button>
            {advanced && (
              <div className="rise mt-4 grid grid-cols-2 gap-x-8 gap-y-4 max-md:grid-cols-1">
                <label className="block"><span className="kicker block mb-1">Frames to use</span>
                  <input type="number" min={multi ? 24 : 12} max={multi ? 2000 : 240} placeholder="Automatic" className="field" disabled={busy} value={options.frames} onChange={(e) => set({ frames: e.target.value })} />
                </label>
                <label className="block"><span className="kicker block mb-1">Processor threads</span>
                  <input type="number" min="1" max="64" placeholder="Automatic" className="field" disabled={busy} value={options.threads} onChange={(e) => set({ threads: e.target.value })} />
                </label>
                <Toggle checked={options.confidence} disabled={busy} onChange={(v) => set({ confidence: v })} label="Rate how reliable each surface is" note="Adds a heatmap you can switch on in the viewer." />
                <Toggle checked={options.lod} disabled={busy} onChange={(v) => set({ lod: v })} label="Make lighter versions" note="Faster to open here, and small enough for web pages." />
                <Toggle checked={options.completion && drone && !options.pick} disabled={busy || !drone || Boolean(options.pick)} onChange={(v) => set({ completion: v })} label="Estimate sides that were never filmed" note="Drone footage only. For viewing, not measuring." />
                <Toggle checked={options.repair} disabled={busy} onChange={(v) => set({ repair: v })} label="Repair the mesh" note="Writes a repaired copy and keeps the original." />
                <Toggle checked={options.dsm} disabled={busy} onChange={(v) => set({ dsm: v })} label="Terrain model and map picture" note="A height map of the ground, seen from above." />
                <Toggle checked={options.splat} disabled={busy || health?.splat === false} onChange={(v) => set({ splat: v })} label="Gaussian splat" note={health?.splat === false ? 'The trainer is not installed on this PC.' : 'A second, photographic way to view the scene. Adds a long step.'} />
                {multi && <Toggle checked={options.matching === 'exhaustive'} disabled={busy} onChange={(v) => set({ matching: v ? 'exhaustive' : 'auto' })} label="Compare every frame with every other" note="Much slower. Try it if the videos failed to connect." />}
                {multi && <Toggle checked={options.separateComponents} disabled={busy} onChange={(v) => set({ separateComponents: v })} label="Model unconnected videos separately" note="Instead of forcing them into one scene." />}
                {options.repair && (
                  <div className="col-span-full"><Collapsible title="Repair settings">
                    <RepairSettings value={options.repairSettings} disabled={busy} onChange={(repairSettings) => set({ repairSettings })} />
                  </Collapsible></div>
                )}
              </div>
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-0 self-start space-y-3">
          <div className="panel p-4 space-y-3">
            <h2 className="font-semibold">Your model</h2>
            <dl className="text-[13px] space-y-1.5">
              {[
                ['Making', capture.title],
                ['From', multi ? `${session?.videos?.length || 0} videos` : file ? '1 video' : 'No video yet'],
                wantsPick && canPick && ['Selected', options.pick ? 'Yes' : hasVideo ? 'Not yet' : 'After adding a video'],
                ['Built on', remote ? gpu.use.name : `This ${COMPUTER}`],
                ['Detail', QUALITY.find((q) => q.id === options.quality).title],
              ].filter(Boolean).map(([label, text]) => (
                <div key={label} className="flex justify-between gap-3"><dt className="text-muted">{label}</dt><dd className="text-right">{text}</dd></div>
              ))}
            </dl>
            <button type="button" className="btn btn-primary w-full py-2.5 text-[15px]" onClick={onStart} disabled={!canStart || busy}>
              Build 3D model
            </button>
            {wantsPick && canPick && hasVideo && !options.pick && !busy && (
              <p className="kicker">{options.oneSide ? `Click the ${subject} in the picture first.` : 'Nothing selected: '}{options.oneSide ? '' : capture.pick ? 'whatever the camera circles is kept.' : 'the whole scene is kept.'}</p>
            )}
            {busy && <p className="kicker">Another model is being built. This one can start when it finishes.</p>}
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          {blocked && (
            <Notice kind="warn">
              <p className="font-semibold mb-1">This {COMPUTER} cannot build models</p>
              {readiness.blockers.map((item) => <p key={item.code} className="mt-1.5">{item.requirement}. {item.detail}</p>)}
              {readiness.demoMode && <p className="mt-2">You can still open the sample model.</p>}
            </Notice>
          )}
          {!blocked && readiness?.warnings?.length > 0 && (
            <details className="panel px-3.5 py-2.5 text-[13px]">
              <summary className="cursor-pointer">{readiness.warnings.length} note{readiness.warnings.length > 1 ? 's' : ''} about this {COMPUTER}</summary>
              {readiness.warnings.map((item) => <p key={item.code} className="mt-2 text-muted"><span className="text-ink">{item.requirement}.</span> {item.detail}</p>)}
            </details>
          )}
        </aside>
      </div>
    </div>
  );
}
