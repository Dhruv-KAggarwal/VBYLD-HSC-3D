import { Refusal, isAcademic, planOf, reply, requireUser, route, saveEntitlement } from '../server/core.js';

/** A confirmed school or university address gives a year, renewed by asking again. */
export const POST = route(async (request) => {
  const user = await requireUser(request);
  if (!user.confirmed) throw new Refusal(403, 'Confirm your email address first. We sent you a link.');
  if (!isAcademic(user.email)) throw new Refusal(403, 'This does not look like a school or university address. Sign in with your student email, or write to us if yours is different.');
  const [row] = await saveEntitlement({ user_id: user.id, student_until: new Date(Date.now() + 366 * 86_400_000).toISOString() });
  return reply(planOf(row));
});
