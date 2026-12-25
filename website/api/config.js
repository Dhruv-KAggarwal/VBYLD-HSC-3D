import { accountsOpen, reply, route, salesOpen, settings } from '../server/core.js';

/** What the account page may know: the public address and key, never a secret. */
export const GET = route(async () => {
  const s = settings();
  return reply(accountsOpen(s) ? { open: true, sales: salesOpen(s), url: s.supabaseUrl, key: s.publicKey } : { open: false, sales: false });
});
