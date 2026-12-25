import { db, entitlement, planOf, reply, requireUser, route } from '../server/core.js';

export const GET = route(async (request) => {
  const user = await requireUser(request);
  const row = await entitlement(user.id);
  const devices = await db('GET', 'devices', `?user_id=eq.${user.id}&select=id,name,approved_at,seen_at&order=approved_at.desc&limit=20`);
  return reply({ email: user.email, confirmed: user.confirmed, ...planOf(row), hasBilling: Boolean(row?.customer_id), devices });
});
