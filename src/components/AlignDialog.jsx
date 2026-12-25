/** Match landmarks between the model seen from above and the satellite picture. */

import { useEffect, useRef, useState } from 'react';
import { fromPixel, solveAlignment } from '../../lib/satellite.mjs';

const COLOURS = ['#38bdf8', '#f59e0b', '#a3e635', '#f472b6', '#c084fc', '#fb7185', '#2dd4bf', '#facc15'];

/** A picture that zooms with the wheel, pans by dragging and is marked by clicking. */
function PickImage({ image, points, onPick, title }) {
  const ref = useRef(null);
  const view = useRef(null);
  const press = useRef(null);
  const drawRef = useRef(null);

  drawRef.current = () => {
    const canvas = ref.current;
    if (!canvas) return;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    const ratio = devicePixelRatio || 1;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    if (!view.current) {
      const zoom = Math.min(w / image.width, h / image.height);
      view.current = { zoom, x: (w - image.width * zoom) / 2, y: (h - image.height * zoom) / 2 };
    }
    const { zoom, x, y } = view.current;
    const g = canvas.getContext('2d');
    g.scale(ratio, ratio);
    g.fillStyle = '#0b1117';
    g.fillRect(0, 0, w, h);
    g.imageSmoothingEnabled = zoom < 3;
    g.drawImage(image, x, y, image.width * zoom, image.height * zoom);
    points.forEach((p, i) => {
      const [px, py] = [x + p[0] * zoom, y + p[1] * zoom];
      g.strokeStyle = '#000';
      g.lineWidth = 4;
      const cross = () => { g.beginPath(); g.moveTo(px - 10, py); g.lineTo(px + 10, py); g.moveTo(px, py - 10); g.lineTo(px, py + 10); g.stroke(); };
      cross();
      g.strokeStyle = COLOURS[i % COLOURS.length];
      g.lineWidth = 2;
      cross();
      g.font = 'bold 14px sans-serif';
      g.lineWidth = 3;
      g.strokeStyle = '#000';
      g.strokeText(String(i + 1), px + 8, py - 8);
      g.fillStyle = COLOURS[i % COLOURS.length];
      g.fillText(String(i + 1), px + 8, py - 8);
    });
  };

  useEffect(() => { drawRef.current(); });
  useEffect(() => {
    const canvas = ref.current;
    const observer = new ResizeObserver(() => { view.current = null; drawRef.current(); });
    observer.observe(canvas);
    // React attaches wheel listeners as passive, which cannot stop the page scrolling.
    const wheel = (event) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const [mx, my] = [event.clientX - rect.left, event.clientY - rect.top];
      const v = view.current;
      const zoom = Math.min(24, Math.max(0.05, v.zoom * Math.exp(-event.deltaY * 0.0015)));
      v.x = mx - ((mx - v.x) * zoom) / v.zoom;
      v.y = my - ((my - v.y) * zoom) / v.zoom;
      v.zoom = zoom;
      drawRef.current();
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); canvas.removeEventListener('wheel', wheel); };
  }, [image]);

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col">
      <p className="kicker mb-1">{title}</p>
      <canvas
        ref={ref} className="flex-1 min-h-0 w-full rounded cursor-crosshair touch-none" aria-label={title}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press.current = { x: e.clientX, y: e.clientY, moved: false }; }}
        onPointerMove={(e) => {
          if (!press.current) return;
          const [dx, dy] = [e.clientX - press.current.x, e.clientY - press.current.y];
          if (!press.current.moved && Math.hypot(dx, dy) < 4) return;
          press.current = { x: e.clientX, y: e.clientY, moved: true };
          view.current.x += dx;
          view.current.y += dy;
          drawRef.current();
        }}
        onPointerUp={(e) => {
          const pressed = press.current;
          press.current = null;
          if (!pressed || pressed.moved) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const { zoom, x, y } = view.current;
          const p = [(e.clientX - rect.left - x) / zoom, (e.clientY - rect.top - y) / zoom];
          if (p[0] >= 0 && p[1] >= 0 && p[0] <= image.width && p[1] <= image.height) onPick(p);
        }}
      />
    </div>
  );
}

export function AlignDialog({ model, mosaic, centre, current, onApply, onClose }) {
  const [modelPoints, setModelPoints] = useState([]);
  const [mapPoints, setMapPoints] = useState([]);
  const count = Math.min(modelPoints.length, mapPoints.length);
  const pairs = Array.from({ length: count }, (_, i) => ({
    model: model.toModel(modelPoints[i]), ground: fromPixel(mosaic.plan, mapPoints[i]),
  }));
  const solved = solveAlignment(pairs, centre, current);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Each side may run at most one point ahead, so the numbers always correspond.
  const add = (list, other, set) => (p) => { if (list.length <= other.length) set([...list, p]); else set([...list.slice(0, -1), p]); };

  let status = 'Click a landmark on the left, then the same spot on the right. Use ground points such as path corners or court lines, not rooftops.';
  if (modelPoints.length > count) status = `Now click point ${count + 1} on the satellite picture.`;
  else if (mapPoints.length > count) status = `Now click point ${count + 1} on your model.`;
  else if (count === 1) status = 'One point only moves the picture. Add a second, far from the first, to fix rotation and size.';
  else if (count === 2) status = 'Ready. A third point shows how accurate the match is.';
  else if (count > 2) status = `${count} points agree to within ${solved.error.toFixed(1)} m.`;

  return (
    <div className="fixed inset-0 z-50 bg-canvas p-4 flex flex-col gap-3" role="dialog" aria-modal="true" aria-label="Match landmarks">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-sm font-semibold">Match landmarks</h2>
        <p className="text-xs text-ink-soft flex-1" role="status">{status}</p>
        <button
          type="button" className="btn py-1 px-3 text-xs" disabled={!modelPoints.length && !mapPoints.length}
          onClick={() => {
            const last = Math.max(modelPoints.length, mapPoints.length) - 1;
            setModelPoints((p) => p.slice(0, last));
            setMapPoints((p) => p.slice(0, last));
          }}
        >Undo</button>
        <button type="button" className="btn py-1 px-3 text-xs" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-toggle-on py-1 px-3 text-xs" disabled={!solved} onClick={() => onApply(solved, count)}>Apply</button>
      </div>
      <div className="flex-1 min-h-0 flex gap-3 max-md:flex-col">
        <PickImage image={model.canvas} points={modelPoints} title="Your model from above" onPick={add(modelPoints, mapPoints, setModelPoints)} />
        <PickImage image={mosaic.canvas} points={mapPoints} title={`Satellite · ${mosaic.source.label} (north up)`} onPick={add(mapPoints, modelPoints, setMapPoints)} />
      </div>
      <p className="kicker normal-case tracking-normal">Scroll to zoom, drag to move, click to place a point. {mosaic.source.attribution}</p>
    </div>
  );
}
