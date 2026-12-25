import { Refusal, dodo, entitlement, planOf, readJson, reply, requireUser, route, salesOpen, settings } from '../server/core.js';

export const POST = route(async (request) => {
  const s = settings();
  if (!salesOpen(s)) throw new Refusal(503, 'Paid plans are not on sale yet.');
  const user = await requireUser(request);
  const { plan } = await readJson(request);
  const product = Object.hasOwn(s.products, plan) ? s.products[plan] : null;
  if (!product) throw new Refusal(400, 'Choose monthly or yearly.');
  const row = await entitlement(user.id);
  const now = planOf(row);
  if (now.plan === 'professional' && !now.ending) throw new Refusal(409, 'You already have the Professional plan. Use "Manage billing" to change it.');
  const session = await dodo('POST', '/checkouts', {
    product_cart: [{ product_id: product, quantity: 1 }],
    customer: row?.customer_id ? { customer_id: row.customer_id } : { email: user.email },
    // How the webhook knows whose payment this was.
    metadata: { user_id: user.id, period: plan },
    return_url: `${new URL(request.url).origin}/account?paid=1`,
  });
  if (!session.checkout_url) throw new Error('checkout session without an address');
  return reply({ url: session.checkout_url });
});
