/** A window over the app. Escape, the cross and a click outside all close it. */

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog
      ref={ref} aria-label={title} onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}
      className="m-auto w-[min(560px,calc(100vw-32px))] max-h-[calc(100vh-64px)] rounded-xl border border-line bg-panel text-ink p-0 backdrop:bg-black/50"
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-4 mb-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" className="btn btn-quiet px-2 -mt-1 -mr-2" onClick={() => ref.current.close()} aria-label="Close"><X size={17} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Text to take elsewhere, with a button that copies it. */
export function CopyText({ text, label }) {
  return (
    <span className="flex gap-2">
      <input readOnly value={text} aria-label={label} className="field font-mono text-[13px]" onFocus={(e) => e.target.select()} />
      <button type="button" className="btn shrink-0" onClick={() => navigator.clipboard?.writeText(text)}>Copy</button>
    </span>
  );
}
