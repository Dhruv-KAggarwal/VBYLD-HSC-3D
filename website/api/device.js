import { Refusal, accountsOpen, db, digest, entitlement, planOf, readJson, reply, requireUser, route, secret, shortCode, signLicense } from '../server/core.js';

const MINUTES = 15;
const seats = 3;
const own = (body) => {
  if (!/^[0-9a-f-]{36}$/i.test(body.id || '') || typeof body.secret !== 'string') throw new Refusal(400, 'The request is not valid.');
  return `?id=eq.${body.id}&secret_hash=eq.${digest(body.secret)}`;
};

/**
 * Signing in the desktop app without typing a password into it. The app asks for
 * a code and shows it; the person approves that code on this site while signed
 * in; the app then collects its licence with a secret only it has seen.
 */
const actions = {
  async start(body) {
    await db('DELETE', 'devices', `?user_id=is.null&created_at=lt.${new Date(Date.now() - 3_600_000).toISOString()}`, undefined, 'return=minimal');
    const mine = secret();
    const [row] = await db('POST', 'devices', '', { code: shortCode(), secret_hash: digest(mine), name: String(body.name || 'Windows PC').slice(0, 60) });
    return { id: row.id, secret: mine, code: row.code, minutes: MINUTES };
  },
  async approve(body, request) {
    const user = await requireUser(request);
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const since = new Date(Date.now() - MINUTES * 60_000).toISOString();
    if (code.length !== 8) throw new Refusal(400, 'The code has eight letters and numbers.');
    const [row] = await db('PATCH', 'devices', `?code=eq.${code}&user_id=is.null&created_at=gt.${since}`, { user_id: user.id, approved_at: new Date().toISOString(), code: null });
    if (!row) throw new Refusal(404, 'That code is not valid any more. Start again in the app.');
    // The oldest PC gives up its place when a new one goes over the limit.
    const all = await db('GET', 'devices', `?user_id=eq.${user.id}&select=id&order=approved_at.desc`);
    for (const old of all.slice(seats)) await db('DELETE', 'devices', `?id=eq.${old.id}`, undefined, 'return=minimal');
    return { ok: true, name: row.name };
  },
  async license(body) {
    const [row] = await db('PATCH', 'devices', own(body), { seen_at: new Date().toISOString() });
    if (!row) throw new Refusal(410, 'This PC is signed out.');
    if (!row.user_id) {
      if (Date.parse(row.created_at) < Date.now() - MINUTES * 60_000) throw new Refusal(410, 'The code ran out. Start again.');
      return { waiting: true };
    }
    const { plan, until } = planOf(await entitlement(row.user_id));
    const [person] = await db('GET', 'people', `?id=eq.${row.user_id}&select=email`);
    return { license: signLicense({ user: row.user_id, email: person?.email || '', device: row.id, plan, until }) };
  },
  async leave(body) { await db('DELETE', 'devices', own(body), undefined, 'return=minimal'); return { ok: true }; },
  async remove(body, request) {
    const user = await requireUser(request);
    if (!/^[0-9a-f-]{36}$/i.test(body.id || '')) throw new Refusal(400, 'The request is not valid.');
    await db('DELETE', 'devices', `?id=eq.${body.id}&user_id=eq.${user.id}`, undefined, 'return=minimal');
    return { ok: true };
  },
};

export const POST = route(async (request) => {
  if (!accountsOpen()) throw new Refusal(503, 'Accounts are not open yet.');
  const body = await readJson(request);
  if (!Object.hasOwn(actions, body.action)) throw new Refusal(400, 'The request is not valid.');
  return reply(await actions[body.action](body, request));
});
