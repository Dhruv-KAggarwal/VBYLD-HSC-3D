/** "I only filmed one side": the switch, and the one-time download behind it. */

import { useEffect, useState } from 'react';
import { getAi, installAi, stopAi } from '../api.js';
import { Notice, Toggle } from './ui.jsx';

export function OneSide({ value, onChange, subject, remote, disabled }) {
  const [ai, setAi] = useState(null);
  const installing = Boolean(ai?.installing);
  useEffect(() => {
    if (!value || remote) return undefined;
    const read = () => getAi().then(setAi).catch(() => {});
    read();
    if (!installing) return undefined;
    const timer = setInterval(read, 1500);
    return () => clearInterval(timer);
  }, [value, remote, installing]);
  const act = (action) => action().then(setAi).catch((error) => setAi((a) => ({ ...a, error: error.message })));
  return (
    <div className="mt-5 space-y-3">
      <Toggle
        checked={value} disabled={disabled} onChange={onChange} label="I only filmed one side"
        note={`The AI estimates the rest of the ${subject} from the picture you clicked in. Good for looking at, not for measuring.`}
      />
      {value && remote && <p className="kicker">The AI add-on must be installed on the rented PC. Switch this on there once to install it.</p>}
      {value && !remote && ai?.supported === false && <Notice kind="warn">This needs an NVIDIA card, so it does not work on a Mac. You can connect a PC that has one under Rented GPU.</Notice>}
      {value && !remote && ai && ai.supported !== false && !ai.installed && (
        <div className="panel p-3.5 space-y-2.5">
          {installing ? (
            <>
              <p role="status">{ai.step} <span className="tabular-nums text-muted">{Math.floor(ai.share * 100)}%</span></p>
              <div className="h-2 rounded-full bg-line overflow-hidden"><div className="h-full bg-accent transition-[width]" style={{ width: `${ai.share * 100}%` }} /></div>
              <button type="button" className="btn" onClick={() => act(stopAi)}>Pause</button>
            </>
          ) : (
            <>
              <p>This needs a one-time download of about 11 GB. It stays on this PC, and your pictures do too.</p>
              <button type="button" className="btn btn-primary" onClick={() => act(installAi)}>Download the AI add-on</button>
            </>
          )}
          {ai.error && <Notice kind="error">{ai.error}</Notice>}
        </div>
      )}
    </div>
  );
}
