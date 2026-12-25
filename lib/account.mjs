/**
 * The signed-in account of this installation.
 *
 * The app never sees a password. It shows a code, the person approves it on the
 * website, and the app collects a licence signed with a key only the site has.
 * That licence is checked here without internet and lasts two weeks, so a PC on
 * a building site keeps working; it is renewed quietly when there is a network.
 *
 * Everything is off until lib/account.config.json names a site and its key.
 */

import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson } from './multivideo/manifest.mjs';

export const accountConfig = () => JSON.parse(readFileSync(new URL('./account.config.json', import.meta.url), 'utf8'));

/** The claims of a genuine, unexpired licence, or null. */
export function readLicense(license, publicKey, now = Date.now()) {
  try {
    const [body, signature] = String(license).split('.');
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(body), key, Buffer.from(signature, 'base64url'))) return null;
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    // A clock set back past the day of issue is no way to stretch a licence.
    if (claims.v !== 1 || !(Date.parse(claims.expires) > now) || Date.parse(claims.issued) > now + 86_400_000) return null;
    return claims;
  } catch { return null; }
}

/** The plan a licence gives right now; a paid period can end before the licence does. */
export const planNow = (claims, now = Date.now()) => (claims && claims.plan !== 'none' && Date.parse(claims.until) > now ? claims.plan : 'none');

export function createAccount({ root, config = accountConfig(), request = fetch }) {
  const path = join(root, 'account.json');
  const open = Boolean(config.site && config.publicKey);
  let state = null;
  let pending = null;
  let checkedAt = 0;

  const load = async () => (state ??= (await readJson(path).catch(() => null)) || {});
  const ask = async (body) => {
    const response = await request(`${config.site}/api/device`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(answer.error || `The account service answered ${response.status}.`), { status: response.status });
    return answer;
  };
  const forget = async () => { state = {}; await rm(path, { force: true }); };

  /** Collect a fresh licence. Being offline is fine; being signed out is not. */
  async function renew(device) {
    try {
      const answer = await ask({ action: 'license', id: device.id, secret: device.secret });
      if (answer.waiting) return false;
      if (!readLicense(answer.license, config.publicKey)) throw new Error('The licence from the website could not be verified.');
      state = { id: device.id, secret: device.secret, license: answer.license };
      await writeJson(path, state);
      return true;
    } catch (error) {
      if (error.status === 410 && device === state) await forget();
      if (error.status === 410 || device !== state) throw error;
      return false;
    }
  }

  async function view() {
    if (!open) return { open: false };
    await load();
    if (pending) {
      const waiting = pending;
      try { if (await renew(waiting)) pending = null; } catch (error) {
        if (pending === waiting && error.status === 410) pending = null;
      }
    } else if (state.id && Date.now() - checkedAt > 6 * 3_600_000) {
      checkedAt = Date.now();
      await renew(state).catch(() => {});
    }
    const claims = readLicense(state.license, config.publicKey);
    return {
      open: true, required: Boolean(config.required), site: config.site,
      signedIn: Boolean(claims), email: claims?.email || null, plan: planNow(claims), until: claims?.until || null,
      // The licence itself: how long the app goes on without internet.
      offlineUntil: claims?.expires || null,
      pending: pending ? { code: pending.code, url: `${config.site}/account?code=${pending.code}` } : null,
    };
  }

  return {
    view,
    async signIn() {
      if (!open) throw Object.assign(new Error('Accounts are not open yet.'), { status: 503 });
      pending = await ask({ action: 'start', name: hostname() });
      return view();
    },
    async signOut() {
      await load();
      pending = null;
      if (state.id) await ask({ action: 'leave', id: state.id, secret: state.secret }).catch(() => {});
      await forget();
      return view();
    },
    async refresh() { checkedAt = 0; return view(); },
    /** Why a new model may not be started, or null. Finished models always open. */
    async refusal() {
      if (!open || !config.required) return null;
      const now = await view();
      if (!now.signedIn) return 'Sign in to build a model. It is free for students.';
      return now.plan === 'none' ? 'This account has no active plan. Choose one on the website, or confirm that you are a student.' : null;
    },
  };
}
