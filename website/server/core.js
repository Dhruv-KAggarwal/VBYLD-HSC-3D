/**
 * Shared by the functions in api/. No packages: Supabase and Dodo Payments are
 * both plain HTTPS, and Node signs and verifies.
 */
import { createHash, createHmac, createPrivateKey, randomBytes, sign, timingSafeEqual } from 'node:crypto';

const env = (name) => (process.env[name] || '').trim();
export const settings = () => ({
  supabaseUrl: env('SUPABASE_URL').replace(/\/$/, ''),
  publicKey: env('SUPABASE_PUBLISHABLE_KEY'),
  secretKey: env('SUPABASE_SECRET_KEY'),
  dodoKey: env('DODO_PAYMENTS_API_KEY'),
  dodoSecret: env('DODO_PAYMENTS_WEBHOOK_SECRET'),
  dodoHost: env('DODO_PAYMENTS_LIVE') === '1' ? 'https://live.dodopayments.com' : 'https://test.dodopayments.com',
  products: { month: env('DODO_PRODUCT_MONTH'), year: env('DODO_PRODUCT_YEAR') },
  licenseKey: env('LICENSE_PRIVATE_KEY'),
});
export const accountsOpen = (s = settings()) => Boolean(s.supabaseUrl && s.publicKey && s.secretKey);
export const salesOpen = (s = settings()) => Boolean(accountsOpen(s) && s.dodoKey && s.dodoSecret && s.products.month && s.products.year);

export class Refusal extends Error { constructor(status, message) { super(message); this.status = status; } }
export const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Turns a handler's Refusal into its answer and hides every other error. */
export const route = (action) => async (request) => {
  try { return await action(request); } catch (error) {
    if (error instanceof Refusal) return reply({ error: error.message }, error.status);
    console.error(error);
    return reply({ error: 'Something went wrong on our side. Please try again.' }, 500);
  }
};
export async function readJson(request) {
  const text = await request.text();
  if (text.length > 20_000) throw new Refusal(413, 'That is too long.');
  try { const value = JSON.parse(text || '{}'); if (value && typeof value === 'object') return value; } catch { /* refused below */ }
  throw new Refusal(400, 'The request is not valid.');
}

// --- Supabase -------------------------------------------------------------

/** Legacy service keys are JWTs and must also be sent as a bearer; new ones must not. */
const adminHeaders = (key) => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' });

/** One request to the database, past row security. `query` is PostgREST syntax. */
export async function db(method, table, query = '', body = undefined, prefer = 'return=representation') {
  const s = settings();
  const response = await fetch(`${s.supabaseUrl}/rest/v1/${table}${query}`, {
    method, headers: { ...adminHeaders(s.secretKey), Prefer: prefer }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`database ${method} ${table}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

/** The signed-in person behind a request, checked with Supabase every time. */
export async function requireUser(request) {
  const s = settings();
  if (!accountsOpen(s)) throw new Refusal(503, 'Accounts are not open yet.');
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) throw new Refusal(401, 'Please sign in.');
  const response = await fetch(`${s.supabaseUrl}/auth/v1/user`, { headers: { apikey: s.publicKey, Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Refusal(401, 'Please sign in again.');
  const user = await response.json();
  if (!user?.id) throw new Refusal(401, 'Please sign in again.');
  return { id: user.id, email: String(user.email || '').toLowerCase(), confirmed: Boolean(user.email_confirmed_at) };
}

/** Removes a person from Supabase; their rows go with them. */
export async function removeUser(id) {
  const s = settings();
  const response = await fetch(`${s.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE', headers: adminHeaders(s.secretKey) });
  if (!response.ok) throw new Error(`delete user: ${response.status} ${(await response.text()).slice(0, 300)}`);
}

// --- Plans ----------------------------------------------------------------

/** Subscription states in which the customer keeps what they paid for. */
const PAID = new Set(['active', 'past_due']);
const DAY = 86_400_000;

/** What someone may use now, from their stored row. */
export function planOf(row, now = Date.now()) {
  const until = (value) => Date.parse(value || '') || 0;
  if (row?.paid_until && (PAID.has(row.subscription_status) || row.subscription_status === 'cancelled') && until(row.paid_until) > now) {
    return { plan: 'professional', until: row.paid_until, period: row.period || null, status: row.subscription_status, ending: Boolean(row.ending) || row.subscription_status === 'cancelled' };
  }
  if (until(row?.student_until) > now) return { plan: 'student', until: row.student_until };
  return { plan: 'none', until: null };
}
export const entitlement = async (userId) => (await db('GET', 'entitlements', `?user_id=eq.${encodeURIComponent(userId)}&limit=1`))[0] || null;
export const saveEntitlement = (row) => db('POST', 'entitlements', '?on_conflict=user_id', { ...row, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=representation');

/** School and university domains: .edu, .edu.xx, .ac.xx, plus any listed by hand. */
export function isAcademic(email, extra = env('STUDENT_DOMAINS')) {
  const domain = String(email).split('@')[1]?.toLowerCase() || '';
  if (!/^[a-z0-9.-]+$/.test(domain)) return false;
  if (/(^|\.)[a-z0-9-]+\.(edu|edu\.[a-z]{2}|ac\.[a-z]{2})$/.test(domain)) return true;
  return extra.split(/[\s,]+/).filter(Boolean).some((d) => domain === d.toLowerCase() || domain.endsWith(`.${d.toLowerCase()}`));
}

// --- Dodo Payments --------------------------------------------------------

export async function dodo(method, path, body) {
  const s = settings();
  const response = await fetch(`${s.dodoHost}${path}`, { method, headers: { Authorization: `Bearer ${s.dodoKey}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error(`payments ${method} ${path}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

/** Standard Webhooks: HMAC over "id.timestamp.body", no older than five minutes. */
export function webhookIsGenuine(headers, body, secret, now = Date.now()) {
  const id = headers.get('webhook-id');
  const stamp = headers.get('webhook-timestamp');
  const given = headers.get('webhook-signature');
  if (!secret || !id || !stamp || !given || !(Math.abs(now / 1000 - Number(stamp)) <= 300)) return false;
  const want = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${stamp}.${body}`).digest();
  return given.split(' ').some((part) => {
    const [version, value] = part.split(',');
    const got = Buffer.from(value || '', 'base64');
    return version === 'v1' && got.length === want.length && timingSafeEqual(got, want);
  });
}

/** Three days past the billing date, so a renewal that is minutes late locks nobody out. */
export const paidUntil = (subscription) => {
  const next = Date.parse(subscription.next_billing_date || '');
  if (!Number.isFinite(next)) return null;
  return new Date(next + (subscription.status === 'cancelled' ? 0 : 3 * DAY)).toISOString();
};

// --- The desktop app ------------------------------------------------------

export const digest = (text) => createHash('sha256').update(String(text)).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
/** Eight characters without the ones people mix up. */
export const shortCode = () => { const set = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; return [...randomBytes(32)].filter((b) => b < 248).slice(0, 8).map((b) => set[b % 31]).join(''); };

/** A statement the app can check without internet, valid for two weeks. */
export function signLicense(claims, now = Date.now()) {
  const pem = settings().licenseKey;
  if (!pem) throw new Refusal(503, 'App sign-in is not open yet.');
  const key = createPrivateKey({ key: Buffer.from(pem, 'base64'), format: 'der', type: 'pkcs8' });
  const body = Buffer.from(JSON.stringify({ v: 1, ...claims, issued: new Date(now).toISOString(), expires: new Date(now + 14 * DAY).toISOString() })).toString('base64url');
  return `${body}.${sign(null, Buffer.from(body), key).toString('base64url')}`;
}
