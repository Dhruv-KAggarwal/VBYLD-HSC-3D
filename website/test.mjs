/** Runs the account functions against stand-ins for Supabase and Dodo Payments. */
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccount, readLicense } from '../lib/account.mjs';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const webhookKey = Buffer.from('a webhook secret for the test').toString('base64');
const ana = randomUUID(); const ben = randomUUID();
const people = { tokenAna: { id: ana, email: 'ana@college.edu.in', email_confirmed_at: 'x' }, tokenBen: { id: ben, email: 'ben@work.example', email_confirmed_at: 'x' }, tokenNew: { id: randomUUID(), email: 'new@uni.edu' } };
const tables = { people: [{ id: ana, email: 'ana@college.edu.in' }, { id: ben, email: 'ben@work.example' }], entitlements: [], devices: [] };
const subscriptions = {};
const seen = [];

const matches = (row, [column, test]) => {
  if (['select', 'order', 'limit', 'on_conflict'].includes(column)) return true;
  const [, op, value] = /^(eq|is|lt|gt)\.(.*)$/.exec(test);
  if (op === 'is') return row[column] == null;
  if (op === 'eq') return String(row[column]) === value;
  return op === 'lt' ? row[column] < value : row[column] > value;
};
globalThis.fetch = async (address, { method = 'GET', headers = {}, body } = {}) => {
  const url = new URL(address);
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  if (url.host === 'site.test') return (await import('./api/device.js')).POST(new Request(address, { method, headers, body }));
  if (url.pathname === '/auth/v1/user') { const user = people[headers.Authorization?.slice(7)]; return user ? json(user) : json({}, 401); }
  if (url.pathname.startsWith('/auth/v1/admin/users/')) {
    assert.equal(method, 'DELETE'); assert.equal(headers.apikey, 'sb_secret_x'); const id = url.pathname.split('/').pop();
    for (const name of Object.keys(tables)) tables[name] = tables[name].filter((r) => r.user_id !== id && r.id !== id);
    return json({});
  }
  if (url.host === 'db.test') {
    assert.equal(headers.apikey, 'sb_secret_x'); assert.equal(headers.Authorization, undefined);
    const name = url.pathname.split('/').pop(); const rows = tables[name]; const tests = [...url.searchParams];
    const found = rows.filter((row) => tests.every((t) => matches(row, t)));
    const value = body && JSON.parse(body);
    if (method === 'GET') return json(url.searchParams.get('order')?.includes('desc') ? found.sort((a, b) => (a.approved_at < b.approved_at ? 1 : -1)) : found);
    if (method === 'DELETE') { tables[name] = rows.filter((r) => !found.includes(r)); return new Response(null, { status: 204 }); }
    if (method === 'PATCH') { found.forEach((r) => Object.assign(r, value)); return json(found); }
    const same = value.user_id && name === 'entitlements' && rows.find((r) => r.user_id === value.user_id);
    if (same) { Object.assign(same, value); return json([same]); }
    const row = { id: randomUUID(), created_at: new Date().toISOString(), user_id: null, ...value }; rows.push(row); return json([row], 201);
  }
  if (url.host === 'test.dodopayments.com') {
    assert.equal(headers.Authorization, 'Bearer dodo'); seen.push([url.pathname, body && JSON.parse(body)]);
    if (url.pathname === '/checkouts') return json({ session_id: 's', checkout_url: 'https://pay.test/s' });
    if (url.pathname.startsWith('/subscriptions/')) return json(subscriptions[url.pathname.split('/').pop()]);
    return json({ link: 'https://pay.test/portal' });
  }
  throw new Error(`unexpected request to ${address}`);
};

let count = 0;
const check = async (name, work) => { await work(); count += 1; console.log(`PASS  ${name}`); };
const get = async (file, token) => { const r = await (await import(`./api/${file}.js`)).GET(new Request(`https://site.test/api/${file}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })); return [r.status, await r.json()]; };
const post = async (file, body, token, extra = {}) => { const r = await (await import(`./api/${file}.js`)).POST(new Request(`https://site.test/api/${file}`, { method: 'POST', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) })); return [r.status, await r.json()]; };

await check('nothing opens before it is configured', async () => {
  assert.deepEqual((await get('config'))[1], { open: false, sales: false });
  assert.equal((await post('checkout', { plan: 'year' }, 'tokenBen'))[0], 503);
  assert.equal((await post('webhook', {}))[0], 503);
});
Object.assign(process.env, {
  SUPABASE_URL: 'https://db.test', SUPABASE_PUBLISHABLE_KEY: 'pk', SUPABASE_SECRET_KEY: 'sb_secret_x', DODO_PAYMENTS_API_KEY: 'dodo', DODO_PAYMENTS_WEBHOOK_SECRET: `whsec_${webhookKey}`,
  DODO_PRODUCT_MONTH: 'pdt_m', DODO_PRODUCT_YEAR: 'pdt_y', LICENSE_PRIVATE_KEY: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
});
await check('the public settings hold no secret', async () => { const [, c] = await get('config'); assert.equal(c.sales, true); assert.ok(!/secret|dodo/.test(JSON.stringify(c))); });
await check('a stranger is refused', async () => { assert.equal((await get('account'))[0], 401); assert.equal((await get('account', 'forged'))[0], 401); });
await check('a student address is accepted, others are not', async () => {
  const { isAcademic } = await import('./server/core.js');
  for (const good of ['a@mit.edu', 'a@cs.ox.ac.uk', 'a@college.edu.in']) assert.ok(isAcademic(good), good);
  for (const bad of ['a@gmail.com', 'a@edu', 'a@mit.edu.evil.com', 'a@fakeedu', 'a@myedu.com', 'mit.edu']) assert.ok(!isAcademic(bad), bad);
  assert.equal((await post('student', {}, 'tokenAna'))[1].plan, 'student');
  assert.equal((await post('student', {}, 'tokenBen'))[0], 403);
  assert.equal((await post('student', {}, 'tokenNew'))[0], 403);
});
await check('checkout carries the buyer and only our two products', async () => {
  assert.equal((await post('checkout', { plan: 'constructor' }, 'tokenBen'))[0], 400);
  assert.equal((await post('checkout', { plan: 'year' }, 'tokenBen'))[1].url, 'https://pay.test/s');
  assert.deepEqual(seen.at(-1)[1].metadata, { user_id: ben, period: 'year' }); assert.equal(seen.at(-1)[1].product_cart[0].product_id, 'pdt_y');
});
const hook = (id, { key = webhookKey, at = Date.now() } = {}) => {
  const body = JSON.stringify({ type: 'subscription.updated', data: { subscription_id: id, status: 'active' } }); const stamp = String(Math.floor(at / 1000));
  return post('webhook', body, null, { 'webhook-id': 'm1', 'webhook-timestamp': stamp, 'webhook-signature': `v1,${createHmac('sha256', Buffer.from(key, 'base64')).update(`m1.${stamp}.${body}`).digest('base64')}` });
};
const later = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
subscriptions.sub1 = { status: 'active', created_at: later(-1), next_billing_date: later(30), product_id: 'pdt_m', metadata: { user_id: ben }, customer: { customer_id: 'cus_1' } };
await check('forged and old payment messages are refused', async () => {
  assert.equal((await hook('sub1', { key: Buffer.from('wrong').toString('base64') }))[0], 401); assert.equal((await hook('sub1', { at: Date.now() - 3_600_000 }))[0], 401);
  assert.equal((await get('account', 'tokenBen'))[1].plan, 'none');
});
await check('a payment turns the plan on, once', async () => {
  await hook('sub1'); await hook('sub1'); const [, a] = await get('account', 'tokenBen'); assert.equal(a.plan, 'professional'); assert.equal(a.period, 'month');
  assert.equal((await post('checkout', { plan: 'year' }, 'tokenBen'))[0], 409); assert.equal((await post('portal', {}, 'tokenBen'))[1].url, 'https://pay.test/portal');
});
await check('a failed renewal turns it off, a cancelled one runs to its end', async () => {
  subscriptions.sub1.status = 'cancelled'; await hook('sub1'); assert.equal((await get('account', 'tokenBen'))[1].ending, true);
  subscriptions.sub1.status = 'on_hold'; await hook('sub1'); assert.equal((await get('account', 'tokenBen'))[1].plan, 'none');
});
await check('an older subscription cannot undo a newer one', async () => {
  subscriptions.sub2 = { ...subscriptions.sub1, status: 'active', created_at: later(0), product_id: 'pdt_y' }; await hook('sub2'); await hook('sub1');
  assert.equal((await get('account', 'tokenBen'))[1].period, 'year');
});
const root = mkdtempSync(join(tmpdir(), 'skyforge-account-'));
const config = { site: 'https://site.test', publicKey, required: true };
const app = createAccount({ root, config });
await check('the app signs in with a code and gets a licence', async () => {
  assert.match(await app.refusal(), /Sign in/);
  const { pending } = await app.signIn(); assert.match(pending.code, /^[A-Z2-9]{8}$/); assert.equal((await app.view()).signedIn, false);
  assert.equal((await post('device', { action: 'approve', code: pending.code }))[0], 401);
  assert.equal((await post('device', { action: 'approve', code: pending.code }, 'tokenBen'))[0], 200);
  assert.equal((await post('device', { action: 'approve', code: pending.code }, 'tokenAna'))[0], 404);
  const v = await app.view(); assert.equal(v.plan, 'professional'); assert.equal(v.email, 'ben@work.example'); assert.equal(await app.refusal(), null);
});
await check('a changed, expired or foreign licence is worthless', async () => {
  const { signLicense } = await import('./server/core.js'); const good = signLicense({ plan: 'none', until: null }); const [body, mark] = good.split('.');
  const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), plan: 'professional' })).toString('base64url');
  assert.ok(readLicense(good, publicKey)); assert.equal(readLicense(`${edited}.${mark}`, publicKey), null); assert.equal(readLicense(good, publicKey, Date.now() + 15 * 86_400_000), null);
  assert.equal(readLicense(good, generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64')), null);
});
await check('it keeps working offline', async () => {
  const offline = createAccount({ root, config, request: async () => { throw new Error('offline'); } }); assert.equal(await offline.refusal(), null);
});
await check('signing the PC out on the website signs it out in the app', async () => {
  const [, a] = await get('account', 'tokenBen'); assert.equal((await post('device', { action: 'remove', id: a.devices[0].id }, 'tokenAna'))[0], 200);
  assert.equal((await get('account', 'tokenBen'))[1].devices.length, 1);
  await post('device', { action: 'remove', id: a.devices[0].id }, 'tokenBen'); assert.equal((await app.refresh()).signedIn, false);
});
await check('a fourth PC replaces the oldest', async () => {
  for (let i = 0; i < 4; i += 1) { const [, d] = await post('device', { action: 'start', name: `PC ${i}` }); await post('device', { action: 'approve', code: d.code }, 'tokenBen'); await new Promise((r) => { setTimeout(r, 5); }); }
  assert.deepEqual((await get('account', 'tokenBen'))[1].devices.map((d) => d.name), ['PC 3', 'PC 2', 'PC 1']);
});
await check('an account is deleted only when nothing is being charged', async () => {
  assert.equal((await post('delete', { confirm: 'ben@work.example' }))[0], 401);
  assert.equal((await post('delete', { confirm: 'x' }, 'tokenBen'))[0], 400);
  assert.equal((await post('delete', { confirm: 'ben@work.example' }, 'tokenBen'))[0], 409);
  subscriptions.sub2.status = 'cancelled'; await hook('sub2');
  assert.equal((await post('delete', { confirm: 'Ben@work.example' }, 'tokenBen'))[0], 200);
  assert.ok(!tables.entitlements.some((r) => r.user_id === ben) && !tables.devices.some((r) => r.user_id === ben)); assert.ok(tables.people.some((r) => r.id === ana));
});
await check('without a configured site the app asks for nothing', async () => { const free = createAccount({ root, config: { site: '', publicKey: '', required: true } }); assert.equal(await free.refusal(), null); assert.deepEqual(await free.view(), { open: false }); });
console.log(`${count} checks passed`);
