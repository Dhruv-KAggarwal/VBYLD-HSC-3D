import { Refusal, entitlement, planOf, readJson, removeUser, reply, requireUser, route } from '../server/core.js';

/** Deletes an account with everything stored about it; the database cascades. */
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const { confirm } = await readJson(request);
  if (String(confirm || '').trim().toLowerCase() !== user.email) throw new Refusal(400, 'Type the email address of this account to confirm.');
  // Otherwise the provider would go on charging someone we no longer know.
  const row = await entitlement(user.id);
  const now = planOf(row);
  if ((now.plan === 'professional' && !now.ending) || row?.subscription_status === 'on_hold') {
    throw new Refusal(409, 'Cancel your subscription under "Manage billing" first, so that you are not charged again.');
  }
  await removeUser(user.id);
  return reply({ ok: true });
});
