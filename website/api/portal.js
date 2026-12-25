import { Refusal, dodo, entitlement, reply, requireUser, route, salesOpen } from '../server/core.js';

/** The payment provider's own page for cards, invoices and cancelling. */
export const POST = route(async (request) => {
  if (!salesOpen()) throw new Refusal(503, 'Billing is not open yet.');
  const user = await requireUser(request);
  const row = await entitlement(user.id);
  if (!row?.customer_id) throw new Refusal(404, 'There is no billing for this account.');
  const back = encodeURIComponent(`${new URL(request.url).origin}/account`);
  const { link } = await dodo('POST', `/customers/${encodeURIComponent(row.customer_id)}/customer-portal/session?return_url=${back}`);
  return reply({ url: link });
});
