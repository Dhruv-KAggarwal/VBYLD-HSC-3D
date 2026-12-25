/** Sign in through the website, and what the account gives. */

import { useEffect, useState } from 'react';
import { getAccount, refreshAccount, signIn, signOut } from '../api.js';
import { Dialog } from './Dialog.jsx';
import { Notice } from './ui.jsx';

const day = (value) => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const PLANS = { professional: 'Professional', student: 'Student', none: 'No active plan' };

export function AccountDialog({ account, onChange, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (action) => {
    setBusy(true);
    setError(null);
    try { onChange(await action()); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const waiting = Boolean(account.pending);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => { getAccount().then(onChange).catch(() => {}); }, 3000);
    return () => clearInterval(timer);
  }, [waiting, onChange]);
  // Someone without a plan has probably gone to the website to get one.
  const choosing = account.signedIn && account.plan === 'none';
  useEffect(() => {
    if (!choosing) return undefined;
    const look = () => { refreshAccount().then(onChange).catch(() => {}); };
    window.addEventListener('focus', look);
    const timer = setInterval(look, 20_000);
    return () => { window.removeEventListener('focus', look); clearInterval(timer); };
  }, [choosing, onChange]);
  const code = account.pending?.code;
  return (
    <Dialog title="Account" onClose={onClose}>
      <div className="space-y-4">
        {account.signedIn ? (
          <>
            <div>
              <p className="font-semibold">{PLANS[account.plan]}</p>
              <p className="kicker">{account.email}</p>
              {account.plan !== 'none' && account.offlineUntil && <p className="kicker mt-1">Works without internet until {day(account.offlineUntil)}.</p>}
            </div>
            {account.plan === 'none' && (
              <div className="panel p-3.5 space-y-2.5">
                <p>{account.required ? 'Choose a plan to build new models. Models you already have always open.' : 'You can choose a plan here.'}</p>
                <div className="flex flex-wrap gap-2">
                  <a className="btn btn-primary" href={`${account.site}/account?plan=year`} target="_blank" rel="noreferrer">Choose a plan</a>
                  <a className="btn" href={`${account.site}/account`} target="_blank" rel="noreferrer">I am a student</a>
                </div>
                <p className="kicker">Come back when you are done. This window updates by itself.</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <a className="btn" href={`${account.site}/account`} target="_blank" rel="noreferrer">Manage plan</a>
              <button type="button" className="btn" disabled={busy} onClick={() => run(refreshAccount)}>Check again</button>
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => run(signOut)}>Sign out</button>
            </div>
          </>
        ) : code ? (
          <>
            <p>Open the sign-in page and check that it shows this code.</p>
            <p className="text-[1.75rem] font-semibold tabular-nums tracking-[.12em]">{code.slice(0, 4)} {code.slice(4)}</p>
            <a className="btn btn-primary" href={account.pending.url} target="_blank" rel="noreferrer">Open the sign-in page</a>
            <p className="kicker" role="status">Waiting for you to finish there.</p>
          </>
        ) : (
          <>
            <p className="text-ink-soft">Use Google or an email address. It happens in your browser, so this app never sees your password.</p>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(signIn)}>Sign in</button>
          </>
        )}
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </Dialog>
  );
}
