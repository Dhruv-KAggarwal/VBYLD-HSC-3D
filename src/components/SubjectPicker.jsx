/**
 * Asks what to make: pause on a clear frame, click the thing, see its outline.
 *
 * A single file plays straight from disk. When the window cannot decode it, or
 * the videos are already staged, frames come from the local service instead.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { MousePointerClick, RotateCcw } from 'lucide-react';
import { drawOutline, prepareOutline, uploadFrameUrl } from '../api.js';
import { formatDuration } from './ui.jsx';

const EDGE = 256;
const LONGEST = 1600;

/** Dim everything outside the mask and draw its edge. */
function paintMask(canvas, mask) {
  const bytes = Uint8Array.from(atob(mask), (c) => c.charCodeAt(0));
  const logits = new Int8Array(bytes.buffer);
  const small = document.createElement('canvas');
  small.width = EDGE; small.height = EDGE;
  const context = small.getContext('2d');
  const picture = context.createImageData(EDGE, EDGE);
  for (let i = 0; i < logits.length; i += 1) {
    const inside = Math.min(1, Math.max(0, 0.5 + logits[i] / 24));
    const edge = Math.max(0, 1 - Math.abs(logits[i]) / 14);
    picture.data[i * 4] = 232 * edge;
    picture.data[i * 4 + 1] = 80 * edge;
    picture.data[i * 4 + 2] = 15 * edge;
    picture.data[i * 4 + 3] = Math.max(170 * (1 - inside), 255 * edge);
  }
  context.putImageData(picture, 0, 0);
  const target = canvas.getContext('2d');
  target.clearRect(0, 0, canvas.width, canvas.height);
  target.imageSmoothingQuality = 'high';
  target.drawImage(small, 0, 0, canvas.width, canvas.height);
}

export function SubjectPicker({ file, session, value, onChange, disabled, subject = 'subject', onUndecodable }) {
  const videoRef = useRef(null);
  const stillRef = useRef(null);
  const overlayRef = useRef(null);
  const prepared = useRef({ key: null, promise: null });
  const request = useRef(0);
  const [source, setSource] = useState(null);
  const [videoId, setVideoId] = useState(value?.video || null);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(value?.time || 0);
  const [points, setPoints] = useState(value?.points || []);
  const [adding, setAdding] = useState(true);
  const [state, setState] = useState('idle');
  const [problem, setProblem] = useState(null);
  const [shape, setShape] = useState(null);

  const staged = session?.videos?.filter((v) => v.settings.enabled) || [];
  const current = staged.find((v) => v.id === videoId) || staged[0] || null;
  const local = file && !current;

  useEffect(() => {
    if (!local) { setSource(null); return undefined; }
    const url = URL.createObjectURL(file);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [file, local]);

  useEffect(() => {
    if (current) { setDuration(current.probe?.durationSeconds || 0); setShape([current.probe?.width, current.probe?.height]); }
  }, [current]);

  const reset = useCallback(() => {
    request.current += 1;
    prepared.current = { key: null, promise: null };
    setPoints([]); setState('idle'); setProblem(null);
    const overlay = overlayRef.current;
    overlay?.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
    onChange(null);
  }, [onChange]);

  // A different video means the old clicks point at nothing.
  const input = file || current?.id;
  const lastInput = useRef(input);
  useEffect(() => {
    if (lastInput.current === input) return;
    lastInput.current = input;
    reset();
    setTime(0);
  }, [input, reset]);

  const seek = (next) => {
    if (points.length) reset();
    setTime(next);
    if (local && videoRef.current) { videoRef.current.pause(); videoRef.current.currentTime = next; }
  };

  /** The paused picture as a JPEG. */
  const grab = async () => {
    if (current) {
      const response = await fetch(uploadFrameUrl(session.id, current.id, time));
      if (!response.ok) throw new Error('This frame could not be read.');
      return response.blob();
    }
    const video = videoRef.current;
    const scale = Math.min(1, LONGEST / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => { canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This frame could not be read.'))), 'image/jpeg', 0.92); });
  };

  const click = async (event) => {
    if (disabled) return;
    const box = overlayRef.current.getBoundingClientRect();
    const inside = adding && !event.altKey;
    const point = [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, inside ? 1 : 0];
    if (!inside && !points.length) return;
    const next = [...points, point];
    setPoints(next);
    setProblem(null);
    setState('working');
    const turn = ++request.current;
    try {
      const at = local ? videoRef.current.currentTime : time;
      const key = `${current?.id || 'file'}@${at.toFixed(3)}`;
      if (prepared.current.key !== key) prepared.current = { key, promise: grab().then(prepareOutline) };
      let still = await prepared.current.promise;
      let outline;
      try { outline = await drawOutline(still.id, next); } catch (failure) {
        if (failure.status !== 410) throw failure;
        // Left alone long enough for the model to be unloaded: load it again.
        prepared.current = { key, promise: grab().then(prepareOutline) };
        still = await prepared.current.promise;
        outline = await drawOutline(still.id, next);
      }
      if (turn !== request.current) return;
      if (!outline.box) { setState('idle'); setProblem('Nothing found at that spot. Click nearer the middle of it.'); return; }
      const overlay = overlayRef.current;
      overlay.width = still.width; overlay.height = still.height;
      paintMask(overlay, outline.mask);
      setState('ready');
      onChange({ points: next, time: at, video: current?.id || null });
    } catch (failure) {
      if (turn !== request.current) return;
      prepared.current = { key: null, promise: null };
      setState('idle');
      setPoints(points);
      setProblem(failure.message);
    }
  };

  const ratio = shape?.[0] && shape?.[1] ? shape[0] / shape[1] : 16 / 9;
  return (
    <div className="space-y-3">
      <div className="rounded-[10px] overflow-hidden bg-[#0f1317] grid place-items-center">
        <div className="relative" style={{ width: `min(100%, calc(56vh * ${ratio}))`, aspectRatio: ratio }}>
          {local && source && (
            <video
              ref={videoRef} src={source} muted playsInline preload="auto" className="absolute inset-0 w-full h-full"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (!v.videoWidth) { onUndecodable?.(); return; }
                setShape([v.videoWidth, v.videoHeight]); setDuration(v.duration); v.currentTime = time || Math.min(0.05, v.duration / 2);
              }}
              onError={() => onUndecodable?.()}
            />
          )}
          {current && <img ref={stillRef} src={uploadFrameUrl(session.id, current.id, time)} alt="" className="absolute inset-0 w-full h-full object-contain" draggable="false" />}
          <canvas ref={overlayRef} onClick={click} className={`absolute inset-0 w-full h-full ${disabled ? '' : 'cursor-crosshair'}`} aria-label={`Click the ${subject} to select it`} />
          {points.map(([u, v, on], i) => (
            <span
              key={`${u}-${v}`}
              className={`absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full border-2 border-white pointer-events-none ${on ? 'bg-accent' : 'bg-[#1b232b]'}`}
              style={{ left: `${u * 100}%`, top: `${v * 100}%` }} title={`Click ${i + 1}`}
            />
          ))}
          {!points.length && !problem && (
            <span className="absolute left-1/2 bottom-4 -translate-x-1/2 pointer-events-none flex items-center gap-2 rounded-full bg-black/75 text-white text-[13px] px-3.5 py-1.5 whitespace-nowrap">
              <MousePointerClick size={15} /> Click the {subject}
            </span>
          )}
          {state === 'working' && <span className="absolute left-1/2 bottom-4 -translate-x-1/2 pointer-events-none rounded-full bg-black/75 text-white text-[13px] px-3.5 py-1.5" role="status">Finding the outline…</span>}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <input
          type="range" min="0" max={Math.max(0.1, duration - 0.05)} step="0.05" value={time} disabled={disabled}
          onChange={(e) => seek(Number(e.target.value))} className="flex-1" aria-label="Position in the video"
        />
        <span className="kicker w-24 text-right">{time.toFixed(1)}s of {formatDuration(duration)}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {staged.length > 1 && (
          <select className="field w-auto max-w-[220px]" value={current?.id} disabled={disabled} onChange={(e) => setVideoId(e.target.value)} aria-label="Video to pick from">
            {staged.map((v) => <option key={v.id} value={v.id}>{v.originalName}</option>)}
          </select>
        )}
        {points.length > 0 && (
          <>
            <button type="button" className={`btn ${adding ? 'btn-toggle-on' : ''}`} aria-pressed={adding} onClick={() => setAdding(true)}>Add a part</button>
            <button type="button" className={`btn ${adding ? '' : 'btn-toggle-on'}`} aria-pressed={!adding} onClick={() => setAdding(false)}>Leave a part out</button>
            <button type="button" className="btn btn-quiet" onClick={reset}><RotateCcw size={14} />Start again</button>
          </>
        )}
        <p className={`kicker ${problem ? 'text-danger' : ''}`} role={problem ? 'alert' : undefined}>
          {problem || (state === 'ready'
            ? 'Only the clear part becomes 3D. If it missed something, click there too.'
            : `Move the slider to a sharp, unobstructed view of the ${subject}.`)}
        </p>
      </div>
    </div>
  );
}
