import { verifyTurnstile } from "../_shared/turnstile.js";
import {
  readBody,
  stripeRequest,
  validKey,
  validWebhookSecret,
} from "../_shared/stripe.js";
import { geography, hash, uuid } from "../collect/security.js";

// An open checkout holds a copy for 35 minutes, so one person can't hold many.
export const LIMITS = { checkoutsPerDay: 2000, checkoutsPerIpPerHour: 10 };
const HOLD_MINIMUM_MS = 30 * 60000;

/**
 * The Checkout Session for a saved order. Built only from the order row, so every retry
 * sends exactly the same request, which Stripe requires when an idempotency key repeats.
 */
export function sessionParams(order) {
  const { origin, tax_behavior, tax_code, countries, image } = order.terms;
  const back = `${origin}/?order=${order.token}`;
  const params = new URLSearchParams({
    mode: "payment",
    // Labels for Stripe's own reporting, from the accepted integration plan.
    integration_identifier: "print_shop_hosted_qmvtxkra",
    origin_context: "web",
    client_reference_id: order.id,
    "metadata[store_order]": order.id,
    // Copied to the charge, so refunds and disputes can find the order.
    "payment_intent_data[metadata][store_order]": order.id,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": order.currency,
    "line_items[0][price_data][unit_amount]": String(order.unit_cents),
    "line_items[0][price_data][tax_behavior]": tax_behavior,
    "line_items[0][price_data][product_data][name]": order.title,
    "line_items[0][price_data][product_data][tax_code]": tax_code,
    "automatic_tax[enabled]": "true",
    "shipping_options[0][shipping_rate_data][type]": "fixed_amount",
    "shipping_options[0][shipping_rate_data][display_name]":
      order.shipping_cents ? "Standard shipping" : "Free shipping",
    "shipping_options[0][shipping_rate_data][fixed_amount][amount]": String(
      order.shipping_cents,
    ),
    "shipping_options[0][shipping_rate_data][fixed_amount][currency]":
      order.currency,
    "shipping_options[0][shipping_rate_data][tax_behavior]": tax_behavior,
    "shipping_options[0][shipping_rate_data][tax_code]": "txcd_92010001",
    expires_at: String(Math.floor(Date.parse(order.expires_at) / 1000)),
    success_url: back,
    cancel_url: `${back}&canceled=1`,
  });
  countries.forEach((country, i) =>
    params.set(`shipping_address_collection[allowed_countries][${i}]`, country),
  );
  if (image?.startsWith("https://"))
    params.set("line_items[0][price_data][product_data][images][0]", image);
  return params;
}

/**
 * Starts a purchase and returns the address of Stripe's payment page.
 * The browser sends a product ID and nothing about money.
 */
export function checkoutHandler({
  supabase,
  cors,
  origins,
  isOwner,
  secrets,
  turnstileSecret,
  request = fetch,
  verify = verifyTurnstile,
  now = Date.now,
}) {
  const rpc = async (name, args) => {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw Error(`${name} failed`);
    return data;
  };
  const hour = () =>
    new Date(Math.floor(now() / 3600000) * 3600000).toISOString();
  const day = () => new Date(now()).toISOString().slice(0, 10) + "T00:00:00Z";
  const budget = (key, bucket, limit) =>
    rpc("take_budget", { p_key: key, p_bucket: bucket, p_limit: limit });

  return async (req) => {
    const headers = cors(req);
    const reply = (status, data = {}) =>
      Response.json(data, { status, headers });
    const origin = req.headers.get("origin") || "";
    if (!origins.includes(origin)) return reply(403);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    if (req.method !== "POST") return reply(405);
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return reply(415);
    try {
      const body = await readBody(req, 4096);
      if (!body) return reply(413);
      let input;
      try {
        input = JSON.parse(new TextDecoder().decode(body));
      } catch {
        return reply(400);
      }
      if (!uuid(input?.product) || !uuid(input?.request_key)) return reply(400);

      const mode = await rpc("store_mode");
      if (mode !== "test" && mode !== "live")
        return reply(409, { error: "closed" });
      // Without the webhook secret a payment would never be recorded, so don't take one.
      const { key, webhook } = secrets[mode];
      if (!validKey(key, mode) || !validWebhookSecret(webhook))
        return reply(503, { error: "not_configured" });

      if (mode === "test") {
        // The sandbox shop is for the owner. Visitors must never land on a test checkout.
        if (!(await isOwner(req))) return reply(409, { error: "closed" });
      } else {
        if (!origin.startsWith("https://")) return reply(403);
        if (!turnstileSecret) return reply(503, { error: "not_configured" });
        if (
          typeof input.token !== "string" ||
          !input.token ||
          input.token.length > 2048
        )
          return reply(400);
        const { ip } = geography(req.headers);
        const visitor = await hash(`${ip}|${day()}`, turnstileSecret);
        if (
          !(await budget("store-checkouts", day(), LIMITS.checkoutsPerDay)) ||
          !(await budget(
            `store:${visitor}`,
            hour(),
            LIMITS.checkoutsPerIpPerHour,
          ))
        )
          return reply(429, { error: "busy" });
        const verdict = await verify(input.token, turnstileSecret, origins);
        if (verdict === "unavailable") return reply(503, { error: "retry" });
        if (verdict !== "ok") return reply(403, { error: "check_failed" });
      }

      const order = await rpc("reserve_store_order", {
        p_request_key: input.request_key,
        p_product: input.product,
        p_livemode: mode === "live",
        p_origin: origin,
      });
      if (order.error) return reply(409, { error: order.error });
      const left = Date.parse(order.expires_at) - now();
      if (order.status !== "pending" || left < 60000)
        return reply(409, { error: "restart" });
      if (order.session_url) return reply(200, { url: order.session_url });
      // Stripe refuses holds under 30 minutes. This attempt may still have reached it, so
      // leave the copy held; it frees itself when the time is up.
      if (left < HOLD_MINIMUM_MS + 15000)
        return reply(409, { error: "restart" });

      let result;
      try {
        result = await stripeRequest("/v1/checkout/sessions", {
          key,
          body: sessionParams(order),
          idempotencyKey: `store-order-${order.id}`,
          request,
        });
      } catch {
        // It may or may not exist. The same request key gets the same session next time.
        return reply(502, { error: "retry" });
      }
      const { status, data } = result;
      if (status >= 500 || status === 409 || status === 429)
        return reply(502, { error: "retry" });
      if (status !== 200) {
        // Codes only: never log keys, buyers or Stripe's full message.
        console.error("Stripe refused a checkout", {
          status,
          code: data?.error?.code,
          param: data?.error?.param,
        });
        await rpc("fail_store_order", { p_order: order.id });
        return reply(503, { error: "unavailable" });
      }
      if (
        data?.object !== "checkout.session" ||
        data.livemode !== (mode === "live") ||
        data.client_reference_id !== order.id ||
        !String(data.url).startsWith("https://")
      )
        return reply(502, { error: "retry" });
      const saved = await rpc("save_store_session", {
        p_order: order.id,
        p_session: data.id,
        p_url: data.url,
      });
      return saved
        ? reply(200, { url: data.url })
        : reply(502, { error: "retry" });
    } catch {
      return reply(503, { error: "retry" });
    }
  };
}
