/** Every measured number the site quotes, in one place. Change it here after a new run. */
export const FACTS = {
  detailedMinutes: 94,
  balancedMinutes: 12,
  frames: '289 of 289',
  area: '818 × 712 m',
  triangles: '1.79 million',
  satellite: 'within 1.5 m',
};
/** What is really open, from the same settings the functions in api/ read. */
const has = (...names) => names.every((name) => process.env[name]);
export const OPEN = { accounts: has('SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY') };
OPEN.sales = OPEN.accounts && has('DODO_PAYMENTS_API_KEY', 'DODO_PAYMENTS_WEBHOOK_SECRET', 'DODO_PRODUCT_MONTH', 'DODO_PRODUCT_YEAR');
export const PRICE = { month: 20, year: 100 };
export const REPO = 'https://github.com/Dhruv-KAggarwal/VBYLD-HSC-3D';
export const SITE = (process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://127.0.0.1:8798')).replace(/\/$/, '');
export const UPDATED = '2026-12-24';
