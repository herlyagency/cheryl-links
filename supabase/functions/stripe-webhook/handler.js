import {
  readBody,
  stripeRequest,
  validKey,
  verifySignature,
} from "../_shared/stripe.js";
import { uuid } from "../collect/security.js";

const SESSION_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
];
// Refund and dispute events point at a charge; charge events carry it.
const CHARGE_EVENTS = [
  "charge.refunded",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
];
export const EVENTS = [...SESSION_EVENTS, ...CHARGE_EVENTS];

const idOf = (value) => (typeof value === "string" ? value : value?.id);

/**
 * Receives Stripe's signed events. An event only says "look at this": the current object is
 * fetched from Stripe and applied in one database transaction together with the event's ID.
 * Any failure answers with an error so Stripe sends the event again.
 */
export function webhookHandler({
  supabase,
  secrets,
  request = fetch,
  now = Date.now,
}) {
  return async (req) => {
    const reply = (status, result) => Response.json({ result }, { status });
    if (req.method !== "POST") return reply(405, "method");
    if (!secrets.test.webhook && !secrets.live.webhook)
      return reply(503, "not_configured");
    try {
      const raw = await readBody(req, 1024 * 1024);
      if (!raw) return reply(413, "too_large");
      const signature = req.headers.get("stripe-signature");
      let mode = null;
      for (const candidate of ["live", "test"])
        if (
          !mode &&
          (await verifySignature(raw, signature, secrets[candidate].webhook, {
            now: now(),
          }))
        )
          mode = candidate;
      if (!mode) return reply(400, "signature");

      const event = JSON.parse(new TextDecoder().decode(raw));
      const live = mode === "live";
      if (
        event?.object !== "event" ||
        !/^evt_[A-Za-z0-9_]+$/.test(event.id) ||
        event.livemode !== live
      )
        return reply(400, "event");
      if (!EVENTS.includes(event.type)) return reply(200, "ignored");
      const { key } = secrets[mode];
      if (!validKey(key, mode)) return reply(503, "not_configured");

      const fetchObject = async (path, id, prefix) => {
        if (typeof id !== "string" || !prefix.test(id)) return null;
        const { status, data } = await stripeRequest(`${path}/${id}`, {
          key,
          request,
        });
        if (status !== 200 || data?.id !== id || data.livemode !== live)
          throw Error("Stripe object unavailable");
        return data;
      };
      const object = event.data?.object;
      let call;
      if (SESSION_EVENTS.includes(event.type)) {
        // Other checkouts on the same Stripe account aren't ours to handle.
        if (!uuid(object?.metadata?.store_order)) return reply(200, "ignored");
        const session = await fetchObject(
          "/v1/checkout/sessions",
          object.id,
          /^cs_[A-Za-z0-9_]+$/,
        );
        if (
          !session ||
          !uuid(session.metadata?.store_order) ||
          session.client_reference_id !== session.metadata.store_order
        )
          return reply(400, "event");
        const shipping = session.collected_information?.shipping_details;
        call = [
          "apply_store_session",
          {
            p_session: {
              id: session.id,
              order: session.metadata.store_order,
              status: session.status,
              payment_status: session.payment_status,
              payment_intent: idOf(session.payment_intent) ?? null,
              currency: session.currency,
              total: session.amount_total,
              tax: session.total_details?.amount_tax ?? null,
              tax_status: session.automatic_tax?.status ?? null,
              email: session.customer_details?.email ?? null,
              name: shipping?.name ?? session.customer_details?.name ?? null,
              address: shipping?.address ?? null,
            },
          },
        ];
      } else {
        const readAt = new Date(now()).toISOString();
        const charge = await fetchObject(
          "/v1/charges",
          event.type === "charge.refunded" ? object?.id : idOf(object?.charge),
          /^(ch|py)_[A-Za-z0-9]+$/,
        );
        if (!uuid(charge?.metadata?.store_order)) return reply(200, "ignored");
        call = [
          "apply_store_charge",
          {
            p_charge: {
              order: charge.metadata.store_order,
              payment_intent: idOf(charge.payment_intent) ?? null,
              refunded: charge.amount_refunded,
              disputed: charge.disputed === true,
            },
            p_read_at: readAt,
          },
        ];
      }
      const { data: result, error } = await supabase.rpc(call[0], {
        p_event: event.id,
        p_type: event.type,
        p_livemode: live,
        ...call[1],
      });
      if (error) return reply(500, "retry");
      if (["missing", "mismatch", "not_ready"].includes(result)) {
        console.error("Store event not applied", { type: event.type, result });
        return reply(409, result);
      }
      return reply(200, result);
    } catch {
      return reply(500, "retry");
    }
  };
}
