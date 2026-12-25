/** The rail beside the 3D view, and the menus that open from it. */

import { useEffect, useRef, useState } from 'react';
import {
  Boxes, Download, Film, Footprints, Layers, Maximize, Minimize, Plane, Rotate3d, Ruler, Satellite, ShieldCheck, Video, Wrench,
} from 'lucide-react';
import { fileUrl } from '../api.js';
import { DOWNLOADS, MEASURE_MODES, NAV_MODES, SHADING } from '../options.js';
import { formatBytes } from './ui.jsx';

const NAV_ICONS = { orbit: Rotate3d, fly: Plane, walk: Footprints };
export const DRAWERS = [
  ['satellite', 'Before / after', Satellite], ['confidence', 'Reliability', ShieldCheck], ['repair', 'Repair', Wrench], ['optimize', 'Lighter', Boxes], ['videos', 'Videos', Film],
];

const Tool = ({ icon: Icon, label, ...props }) => (
  <button type="button" className="tool" {...props}><Icon size={19} strokeWidth={1.7} aria-hidden="true" />{label}</button>
);

/** A button whose menu closes on Escape or a click elsewhere. */
function Menu({ icon, label, active, up = false, children }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="relative" ref={box}>
      <Tool icon={icon} label={label} aria-expanded={open} aria-pressed={active} onClick={() => setOpen(!open)} />
      {open && (
        <div className={`absolute ${up ? 'bottom-0' : 'top-0'} left-full ml-3 panel float rise p-1.5 min-w-[210px] z-30`}>{children}</div>
      )}
    </div>
  );
}

const Item = ({ on, children, ...props }) => (
  <button type="button" aria-pressed={on} className={`w-full flex items-center gap-2 text-left rounded-md px-2.5 py-1.5 text-[13px] cursor-pointer disabled:opacity-45 disabled:cursor-default ${on ? 'bg-accent-soft text-accent-ink font-medium' : 'enabled:hover:bg-card'}`} {...props}>{children}</button>
);
const Heading = ({ children }) => <p className="kicker px-2.5 pt-2 pb-1">{children}</p>;

export function ViewerTools({
  jobId, display, setDisplay, onNav, sceneInfo, onSplat, onCloud, fill, onFill, onAiFill, canFill, drawers, drawer, onDrawer,
  sceneView, onSceneView, fullscreen, downloads,
}) {
  const layer = (key) => setDisplay((d) => ({ ...d, layers: { ...d.layers, [key]: !d.layers[key] } }));
  const viewing = sceneView === 'viewer';
  return (
    <div className="absolute left-3 top-3 bottom-3 z-10 pointer-events-none flex flex-col">
      <div className="panel float p-1 flex flex-col pointer-events-auto max-h-full">
        {NAV_MODES.map((m, i) => (
          <Tool key={m.id} icon={NAV_ICONS[m.id]} label={m.label} title={`${m.hint} (${i + 1})`} aria-pressed={viewing && display.nav === m.id} onClick={() => { onSceneView('viewer'); onNav(m.id); }} />
        ))}
        <div className="h-px bg-line mx-2 my-1" />
        <Menu icon={Ruler} label="Measure" active={display.measure !== 'off'}>
          {MEASURE_MODES.map((m) => <Item key={m.id} on={display.measure === m.id} onClick={() => setDisplay((d) => ({ ...d, measure: d.measure === m.id ? 'off' : m.id }))}>{m.label}</Item>)}
          {display.measure !== 'off' && <Item onClick={() => setDisplay((d) => ({ ...d, measure: 'off' }))}>Stop measuring</Item>}
        </Menu>
        <Menu icon={Layers} label="View">
          <Heading>Surface</Heading>
          {SHADING.map(([id, label]) => <Item key={id} on={display.shading === id} onClick={() => setDisplay((d) => ({ ...d, shading: id }))}>{label}</Item>)}
          <Heading>Show</Heading>
          <Item on={display.layers.mesh && !display.layers.splat} onClick={() => (display.layers.splat ? setDisplay((d) => ({ ...d, layers: { ...d.layers, splat: false, mesh: true } })) : layer('mesh'))}>3D model</Item>
          <Item on={display.layers.grid} onClick={() => layer('grid')}>Ground grid</Item>
          <Item on={Boolean(sceneInfo?.cloud) && display.layers.points} onClick={() => (sceneInfo?.cloud ? layer('points') : onCloud())}>{sceneInfo?.cloud ? 'Point cloud' : 'Point cloud (load)'}</Item>
          {sceneInfo?.splat && <Item on={display.layers.splat} onClick={onSplat}>Gaussian splat</Item>}
          {canFill && (
            <Item on={fill.shown} disabled={fill.progress != null} onClick={onFill} title="Estimated walls and ground where the camera never looked. Not for measuring.">
              {fill.progress != null ? `Estimating sides, ${Math.round(fill.progress)}%` : fill.ready ? 'Estimated sides' : 'Estimate unseen sides'}
            </Item>
          )}
          {canFill && onAiFill && (
            <Item on={fill.ready && fill.ai} disabled={fill.progress != null} onClick={() => onAiFill(!(fill.ready && fill.ai))} title="AI adds surface where the video shows something that could not be measured. An estimate, not for measuring. Click again to take it out.">
              Fill gaps with AI
            </Item>
          )}
        </Menu>
        {drawers.length > 0 && <div className="h-px bg-line mx-2 my-1" />}
        {DRAWERS.filter(([id]) => drawers.includes(id)).map(([id, label, Icon]) => (
          <Tool key={id} icon={Icon} label={label} aria-pressed={drawer === id} onClick={() => onDrawer(drawer === id ? null : id)} />
        ))}
        <div className="h-px bg-line mx-2 my-1" />
        <Tool icon={Video} label="Turntable" aria-pressed={!viewing} onClick={() => onSceneView(viewing ? 'turntable' : 'viewer')} />
        <Tool icon={fullscreen.active ? Minimize : Maximize} label={fullscreen.active ? 'Exit' : 'Full screen'} title="F" aria-pressed={fullscreen.active} onClick={(e) => { e.currentTarget.blur(); fullscreen.toggle(); }} />
        {downloads && (
          <Menu icon={Download} label="Export" up>
            <Heading>Files</Heading>
            {DOWNLOADS.filter(([kind]) => downloads[kind]).map(([kind, label, type]) => (
              <a key={kind} href={fileUrl(jobId, kind)} download={downloads[kind].name} className="flex items-center gap-3 rounded-md px-2.5 py-1.5 text-[13px] hover:bg-card whitespace-nowrap">
                {label}<span className="kicker ml-auto">{type}, {formatBytes(downloads[kind].bytes)}</span>
              </a>
            ))}
          </Menu>
        )}
      </div>
    </div>
  );
}
