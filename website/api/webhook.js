import { Refusal, dodo, entitlement, paidUntil, reply, route, salesOpen, saveEntitlement, settings, webhookIsGenuine } from '../server/core.js';

/**
 * Messages from the payment provider. They can arrive twice or out of order, so
 * a message is only a hint to look: the subscription is read back and stored as
 * it stands now.
 */
export const POST = route(async (request) => {
  const s = settings();
  if (!salesOpen(s)) throw new Refusal(503, 'Not open.');
  const body = await request.text();
  if (!webhookIsGenuine(request.headers, body, s.dodoSecret)) throw new Refusal(401, 'Bad signature.');
  const event = JSON.parse(body);
  const id = event?.data?.subscription_id;
  if (!String(event?.type || '').startsWith('subscription.') || !id) return reply({ ignored: true });
  const subscription = await dodo('GET', `/subscriptions/${encodeURIComponent(id)}`);
  const userId = subscription.metadata?.user_id;
  if (!/^[0-9a-f-]{36}$/i.test(userId || '')) return reply({ ignored: true });
  const period = Object.keys(s.products).find((k) => s.products[k] === subscription.product_id);
  if (!period) return reply({ ignored: true });
  const row = await entitlement(userId);
  // An old, ended subscription must not overwrite the newer one that replaced it.
  if (row?.subscription_id && row.subscription_id !== id && Date.parse(row.subscription_created || 0) > Date.parse(subscription.created_at)) return reply({ ignored: true });
  await saveEntitlement({
    user_id: userId, subscription_id: id, subscription_created: subscription.created_at, subscription_status: subscription.status,
    customer_id: subscription.customer?.customer_id || row?.customer_id || null, period,
    paid_until: paidUntil(subscription), ending: Boolean(subscription.cancel_at_next_billing_date),
  });
  return reply({ ok: true });
});
