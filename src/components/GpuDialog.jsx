/** Build on a stronger PC, or lend this one: both ends of the same line. */

import { useState } from 'react';
import { connectGpu, forgetGpu, shareGpu } from '../api.js';
import { CopyText, Dialog } from './Dialog.jsx';
import { Field, Notice, Segmented } from './ui.jsx';

export function GpuDialog({ gpu, onChange, onClose }) {
  const [side, setSide] = useState(gpu?.share.on ? 'lend' : 'use');
  const [address, setAddress] = useState(gpu?.use?.address || '');
  const [key, setKey] = useState('');
  const [port, setPort] = useState(gpu?.share.port || 8788);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (action) => {
    setBusy(true);
    setError(null);
    try { onChange(await action()); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const share = gpu?.share;
  return (
    <Dialog title="Rented GPU" onClose={onClose}>
      <Segmented label="Which PC is this?" value={side} onChange={(v) => { setSide(v); setError(null); }} options={[['use', 'Build on another PC'], ['lend', 'This is the rented PC']]} />
      <div className="mt-4 space-y-4">
        {side === 'use' ? (
          <>
            <p className="text-ink-soft">Rent a Windows PC with an NVIDIA card from any company you like, install Skyforge on it and choose "This is the rented PC" there. Then enter what it shows.</p>
            {gpu?.use && (
              <div className="panel p-3 flex items-center justify-between gap-3">
                <span><span className="block font-medium">{gpu.use.name}</span><span className="kicker">{gpu.use.address}</span></span>
                <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { setAddress(''); return forgetGpu(); })}>Forget</button>
              </div>
            )}
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { const next = await connectGpu(address, key); setKey(''); return next; }); }}>
              <Field label="Address" note="The public address from the rental company, and the port if it is not 8788."><input className="field" value={address} placeholder="203.0.113.7:8788" onChange={(e) => setAddress(e.target.value)} /></Field>
              <Field label="Key"><input className="field font-mono" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
              <button type="submit" className="btn btn-primary" disabled={busy || !address || !key}>{busy ? 'Connecting…' : gpu?.use ? 'Connect again' : 'Connect'}</button>
            </form>
            <p className="kicker">Your video is sent encrypted to that machine only, and deleted there when the model is back.</p>
          </>
        ) : (
          <>
            <p className="text-ink-soft">Lets your own PC send builds to this one. Anyone with the key can use this GPU, so keep it to yourself.</p>
            {share?.on ? (
              <>
                <Field label="Key"><CopyText label="Key" text={share.key} /></Field>
                <p>Port <strong>{share.port}</strong>. On this network: {share.addresses.map((a) => `${a}:${share.port}`).join(', ') || 'no address found'}</p>
                <p className="kicker">Over the internet, use the public address the rental company gives you and open port {share.port} (TCP) in its settings. If Windows asks, allow Skyforge through the firewall.</p>
                <div className="flex gap-2">
                  <button type="button" className="btn" disabled={busy} onClick={() => run(() => shareGpu({ on: false }))}>Stop sharing</button>
                  <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => run(() => shareGpu({ on: true, renew: true }))}>Make a new key</button>
                </div>
              </>
            ) : (
              <div className="flex items-end gap-3">
                <Field label="Port"><input type="number" min="1024" max="65535" className="field w-28" value={port} onChange={(e) => setPort(e.target.value)} /></Field>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => shareGpu({ on: true, port: Number(port) }))}>Share this GPU</button>
              </div>
            )}
            {share?.problem && <Notice kind="error">{share.problem}</Notice>}
          </>
        )}
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    </Dialog>
  );
}
