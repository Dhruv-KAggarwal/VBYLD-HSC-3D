/** Before/after: satellite pictures from past years against the 3D model. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getPlacement, savePlacement, startRescale } from '../api.js';
import { SENTINEL, customSource, distinctDates, findDates, loadMosaic } from '../imagery.js';
import { IDENTITY, parseLocation } from '../../lib/satellite.mjs';
import { AlignDialog } from './AlignDialog.jsx';
import { Collapsible, Field, Notice, Segmented, Toggle } from './ui.jsx';
import { COMPUTER } from '../options.js';

const CUSTOM_KEY = 'skyforge.imageryUrl';
const MODEL = 'model';

export function SatellitePanel({ job, viewer, busy, task, onRun }) {
  const [text, setText] = useState('');
  const [place, setPlace] = useState(null);
  const [entries, setEntries] = useState([]);
  // null, then 'pictures' while the list is built, then 'dates' while it is dated.
  const [searching, setSearching] = useState(null);
  const [beforeId, setBeforeId] = useState(null);
  const [afterId, setAfterId] = useState(MODEL);
  const [custom, setCustom] = useState(() => localStorage.getItem(CUSTOM_KEY) || '');
  const [align, setAlign] = useState(IDENTITY);
  const [match, setMatch] = useState({ landmarks: 0, error: null });
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(false);
  const [view, setView] = useState({ mode: 'slider', drape: false, surroundings: true, height: 0 });
  const [dialog, setDialog] = useState(null);
  const search = useRef(null);
  const loading = useRef(null);
  const mosaics = useRef(new Map());
  const saveTimer = useRef(null);
  const chosen = useRef(false);
  const alignRef = useRef(align);
  alignRef.current = align;
  const jobId = job.id;

  useEffect(() => {
    getPlacement(jobId).then((saved) => {
      if (saved?.lat == null) return;
      setText(`${saved.lat}, ${saved.lon}`);
      setAlign(saved.align);
      setMatch({ landmarks: saved.landmarks, error: saved.error });
    }).catch(() => {});
    if (viewer) viewer.satellite.onClosed = () => setShown(false);
    return () => { search.current?.abort(); loading.current?.abort(); viewer?.satellite.disable(); };
  }, [jobId, viewer]);

  // A size correction rewrites the saved position along with the model.
  const rescaled = task?.operation === 'rescale' && task.status === 'complete' ? task : null;
  useEffect(() => {
    if (!rescaled) return;
    getPlacement(jobId).then((saved) => { if (saved?.align) setAlign(saved.align); }).catch(() => {});
  }, [rescaled, jobId]);

  let customEntry = null;
  try { customEntry = custom ? customSource(custom) : null; } catch { /* still typing */ }
  const dates = distinctDates(entries, [beforeId, afterId]);
  const sources = [...dates, SENTINEL, ...(customEntry ? [customEntry] : [])];

  const find = useCallback(async () => {
    const next = parseLocation(text);
    if (!next) {
      setError(/goo\.gl/.test(text)
        ? 'Short links hide the coordinates. Open the link in a browser, then copy the long address from the address bar.'
        : 'Enter coordinates such as 30.5161, 76.6598, or paste a Google Maps address.');
      return;
    }
    search.current?.abort();
    loading.current?.abort();
    const controller = new AbortController();
    search.current = controller;
    // A different place makes the old landmark match meaningless.
    if (place && (place.lat !== next.lat || place.lon !== next.lon)) { setAlign(IDENTITY); setMatch({ landmarks: 0, error: null }); }
    viewer.satellite.disable();
    setShown(false);
    mosaics.current.clear();
    setPlace(next);
    setEntries([]);
    setBeforeId(null);
    chosen.current = false;
    setError(null);
    setSearching('pictures');
    try {
      const { dated } = await findDates(next, { signal: controller.signal, onFound: (list) => {
        if (controller.signal.aborted) return;
        setEntries(list);
        // The oldest picture is the most interesting "before", until one is chosen.
        if (!chosen.current) setBeforeId(distinctDates(list).at(-1).id);
      } });
      setSearching('dates');
      setBeforeId((id) => id || SENTINEL.id);
      await dated;
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(`Could not reach the imagery service: ${failure.message}`);
      setBeforeId((id) => id || SENTINEL.id);
    } finally {
      if (search.current === controller) setSearching(null);
    }
  }, [text, place, viewer]);

  const mosaicFor = useCallback(async (id, signal) => {
    const source = sources.find((s) => s.id === id);
    if (!source) throw new Error('Choose a picture first.');
    const key = `${source.id}|${source.template}`;
    if (!mosaics.current.has(key)) {
      const { min, max } = viewer.satellite.bounds();
      const span = Math.min(6000, Math.max(300, Math.max(max[0] - min[0], max[1] - min[1]) * 2.4));
      mosaics.current.set(key, await loadMosaic(source, place, span, { signal, onProgress: setProgress }));
    }
    return mosaics.current.get(key);
  // `sources` is rebuilt every render; its inputs are what matter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, beforeId, afterId, custom, place, viewer]);

  const compare = useCallback(async (before, after) => {
    loading.current?.abort();
    const controller = new AbortController();
    loading.current = controller;
    setError(null);
    setProgress(0);
    try {
      const first = await mosaicFor(before, controller.signal);
      const second = after === MODEL ? null : await mosaicFor(after, controller.signal);
      if (controller.signal.aborted) return;
      viewer.comparison.disable();
      viewer.satellite.set(view);
      chosen.current = true;
      viewer.satellite.show({ before: first, after: second, align: alignRef.current });
      setShown(true);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (loading.current === controller) setProgress(null);
    }
  }, [mosaicFor, viewer, view]);

  const choose = (before, after) => {
    chosen.current = true;
    setBeforeId(before);
    setAfterId(after);
    if (shown) compare(before, after);
  };

  const change = (changes) => { setView((v) => ({ ...v, ...changes })); viewer.satellite.set(changes); };

  const place3d = (next, info = match) => {
    setAlign(next);
    setMatch(info);
    if (viewer.satellite.active) viewer.satellite.setAlign(next);
    const body = { ...place, align: next, ...info };
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => savePlacement(jobId, body).catch((e) => setError(`Could not save the position: ${e.message}`)), 400);
  };

  const openDialog = async () => {
    // Landmarks are easiest to recognise in the picture nearest the flight, so
    // the newest one is used unless a satellite "after" was chosen.
    const id = dates[0]?.id || beforeId;
    const controller = new AbortController();
    loading.current?.abort();
    loading.current = controller;
    setProgress(0);
    setError(null);
    try {
      const mosaic = await mosaicFor(id, controller.signal);
      viewer.satellite.disable();
      setShown(false);
      setDialog({ mosaic, model: viewer.satellite.snapshot(), centre: viewer.satellite.centre() });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      setProgress(null);
    }
  };

  const drift = Math.abs(align.scale - 1);
  const option = (s) => <option key={s.id} value={s.id}>{s.label}</option>;

  return (
    <div className="space-y-3">
      <Notice>
        See the place years before your flight. Looking up pictures contacts Esri or EOX over the internet and sends
        them only the map area. Your video and model stay on this {COMPUTER}.
      </Notice>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); find(); }}>
        <Field label="Where was this filmed?" note="Coordinates, or the address of the place on Google Maps">
          <input className="field" value={text} placeholder="30.5161, 76.6598" onChange={(e) => setText(e.target.value)} />
        </Field>
        <button type="submit" className="btn w-full py-1.5 text-xs" disabled={!text.trim() || searching === 'pictures'}>
          {searching === 'pictures' ? `Finding pictures… ${dates.length} so far` : 'Find satellite pictures'}
        </button>
      </form>
      {error && <Notice kind="error">{error}</Notice>}

      {place && (dates.length > 0 || beforeId) && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Before">
              <select className="field text-xs px-2" value={beforeId || ''} onChange={(e) => choose(e.target.value, afterId)}>
                {!beforeId && <option value="">Choose…</option>}
                {sources.map(option)}
              </select>
            </Field>
            <Field label="After">
              <select className="field text-xs px-2" value={afterId} onChange={(e) => choose(beforeId, e.target.value)}>
                <option value={MODEL}>Your 3D model</option>
                {sources.map(option)}
              </select>
            </Field>
          </div>
          {searching === 'dates' && <p className="text-xs text-muted" role="status">Looking up the day each picture was taken. You can carry on; "published" dates will be replaced.</p>}

          <button type="button" className="btn w-full py-1.5 text-xs" disabled={progress != null} onClick={openDialog}>
            {match.landmarks ? 'Match landmarks again' : '1. Match landmarks'}
          </button>
          {match.landmarks > 1 ? (
            <p className="text-xs text-ink-soft">
              Matched with {match.landmarks} landmarks{match.landmarks > 2 && match.error != null ? `, within ${match.error.toFixed(1)} m` : ''}.
            </p>
          ) : <Notice kind="warn">The video has no GPS or compass, so the picture will not line up until you match at least two landmarks.</Notice>}
          {match.landmarks > 1 && drift > 0.03 && (
            <Notice kind="warn">
              Size check: the satellite says real distances are {align.scale.toFixed(2)}× what this model measures.
              {(job.capture?.type ?? job.metrics?.captureType ?? 'drone') === 'drone' && job.metrics?.altitudeM
                ? ` A flight altitude of about ${Math.round(job.metrics.altitudeM * align.scale)} m would fit better than ${Math.round(job.metrics.altitudeM)} m.` : ''}
              <button
                type="button" className="btn w-full mt-2 py-1.5 text-xs" disabled={busy}
                onClick={() => { viewer.satellite.disable(); onRun(() => startRescale(jobId, align.scale)); }}
              >Correct the model to this size</button>
            </Notice>
          )}

          <button
            type="button" className={`btn w-full py-1.5 text-xs ${shown ? '' : 'btn-toggle-on'}`} disabled={!beforeId || progress != null}
            onClick={() => { if (shown) { viewer.satellite.disable(); setShown(false); } else compare(beforeId, afterId); }}
          >
            {progress != null ? `Loading picture ${Math.round(progress * 100)}%` : shown ? 'Close comparison' : match.landmarks ? 'Compare before and after' : '2. Compare before and after'}
          </button>

          {shown && (
            <div className="panel p-3 space-y-2.5">
              <Segmented
                label="Comparison mode" value={view.mode} onChange={(mode) => change({ mode })}
                options={[['slider', 'Slider'], ['side', 'Side by side'], ['before', 'Before'], ['after', 'After']]}
              />
              <Toggle
                checked={view.drape} onChange={(drape) => change({ drape })} label="Lay the picture over the 3D shape"
                note="The shape is always today's, so older pictures look smeared where buildings did not exist yet."
              />
              <Toggle checked={view.surroundings} onChange={(surroundings) => change({ surroundings })} label="Show surroundings around your model" />
            </div>
          )}

          <Collapsible title="Fine adjustment">
            {[
              ['Rotation', 'rotation', -Math.PI, Math.PI, 0.002, (v) => `${((v * 180) / Math.PI).toFixed(1)}°`],
              ['Size', 'scale', 0.4, 2.5, 0.002, (v) => `${v.toFixed(3)}×`],
            ].map(([label, key, min, max, step, format]) => (
              <label key={key} className="block text-xs">
                <span className="flex justify-between text-muted"><span>{label}</span><span className="font-mono">{format(align[key])}</span></span>
                <input
                  type="range" className="w-full" min={min} max={max} step={step} value={align[key]}
                  onChange={(e) => place3d({ ...align, [key]: Number(e.target.value) })}
                />
              </label>
            ))}
            {[['East / west', 'east', '←', '→'], ['North / south', 'north', '↓', '↑']].map(([label, key, less, more]) => (
              <div key={key} className="flex items-center gap-1 text-xs">
                <span className="text-muted flex-1">{label}</span>
                {[[-10, `${less}10`], [-1, less], [1, more], [10, `10${more}`]].map(([step, name]) => (
                  <button key={step} type="button" className="btn py-0.5 px-2 text-xs" aria-label={`${label} ${step} m`} onClick={() => place3d({ ...align, [key]: align[key] - step })}>{name}</button>
                ))}
              </div>
            ))}
            <label className="block text-xs">
              <span className="flex justify-between text-muted"><span>Map height</span><span className="font-mono">{view.height.toFixed(1)} m</span></span>
              <input type="range" className="w-full" min="-20" max="20" step="0.2" value={view.height} onChange={(e) => change({ height: Number(e.target.value) })} />
            </label>
          </Collapsible>
        </>
      )}

      <Collapsible title="Use your own imagery service">
        <Field label="Tile address" note={`For imagery you have licensed. Kept on this ${COMPUTER}, never saved into the project.`}>
          <input
            className="field" value={custom} placeholder="https://…/{z}/{x}/{y}.jpg"
            onChange={(e) => { setCustom(e.target.value); localStorage.setItem(CUSTOM_KEY, e.target.value); }}
          />
        </Field>
        {custom && !customEntry && <p className="text-xs text-warn">Needs https:// and {'{z}, {x}, {y}'}.</p>}
      </Collapsible>

      {dialog && createPortal(
        <AlignDialog
          {...dialog} current={align} onClose={() => setDialog(null)}
          onApply={({ error: rms, ...next }, landmarks) => {
            setDialog(null);
            place3d(next, { landmarks, error: rms });
            if (beforeId) { alignRef.current = next; compare(beforeId, afterId); }
          }}
        />, document.body,
      )}
    </div>
  );
}
