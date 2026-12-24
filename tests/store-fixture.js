// A complete local shop: the real migrations and handlers, with Stripe and Turnstile replaced.
// Nothing here reaches the network, and every key is a made-up value.
import { createHmac, randomUUID } from "node:crypto";
import { database, owner } from "./database-fixture.js";
import { storeSecrets } from "../supabase/functions/_shared/stripe.js";
import { checkoutHandler } from "../supabase/functions/store-checkout/handler.js";
import { webhookHandler } from "../supabase/functions/stripe-webhook/handler.js";

export const site = "https://cherylxxw.com";
export const env = {
  STRIPE_STORE_TEST_KEY: "rk_test_fixture",
  STRIPE_STORE_TEST_WEBHOOK_SECRET: "whsec_fixturetestfixturetest",
  STRIPE_STORE_LIVE_KEY: "rk_live_fixture",
  STRIPE_STORE_LIVE_WEBHOOK_SECRET: "whsec_fixturelivefixturelive",
};
export const ready = {
  mode: "live",
  ship_countries: ["US", "CA"],
  shipping_cents: 1200,
  tax_behavior: "exclusive",
  tax_code: "txcd_99999999",
  tax_confirmed_mode: "live",
  support_email: "help@example.com",
  returns_policy: "Damaged prints are replaced.",
};
export const address = {
  line1: "1 Test St",
  line2: null,
  city: "Austin",
  state: "TX",
  postal_code: "78701",
  country: "US",
};

export const sign = (raw, secret, at = Date.now()) => {
  const t = Math.floor(at / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return `t=${t},v1=${v1}`;
};

/** Behaves like the parts of Stripe the shop uses, including its idempotency rules. */
export function fakeStripe() {
  const stripe = {
    live: true,
    sessions: new Map(),
    charges: new Map(),
    creates: [],
    // Replace to simulate an outage or a refusal before a request is handled.
    before: async () => {},
    // Replace to simulate something happening before the response gets back.
    after: async () => {},
  };
  const byKey = new Map();
  stripe.request = async (address, options) => {
    const url = new URL(address);
    if (url.origin !== "https://api.stripe.com") throw Error("Wrong host");
    if (
      options.headers.Authorization !==
      `Bearer rk_${stripe.live ? "live" : "test"}_fixture`
    )
      throw Error("Wrong key for this mode");
    const early = await stripe.before(url, options);
    if (early) return early;
    const [, , group, id] = url.pathname.split("/").concat("");
    if (options.method === "POST") {
      const key = options.headers["Idempotency-Key"];
      const body = options.body.toString();
      stripe.creates.push({ key, params: options.body });
      const known = byKey.get(key);
      if (known && known.body !== body)
        return Response.json(
          { error: { code: "idempotency" } },
          { status: 400 },
        );
      const p = options.body;
      const hold = Number(p.get("expires_at")) - Date.now() / 1000;
      if (!known && (hold < 1800 || hold > 86400))
        return Response.json(
          { error: { param: "expires_at" } },
          { status: 400 },
        );
      const session = known?.session || {
        id: `cs_${stripe.live ? "live" : "test"}_${stripe.sessions.size + 1}`,
        object: "checkout.session",
        livemode: stripe.live,
        url: `https://checkout.stripe.com/c/pay/${stripe.sessions.size + 1}`,
        client_reference_id: p.get("client_reference_id"),
        metadata: { store_order: p.get("metadata[store_order]") },
        status: "open",
        payment_status: "unpaid",
        payment_intent: null,
        currency: p.get("line_items[0][price_data][currency]"),
        unit: Number(p.get("line_items[0][price_data][unit_amount]")),
        shipping: Number(
          p.get(
            "shipping_options[0][shipping_rate_data][fixed_amount][amount]",
          ),
        ),
      };
      byKey.set(key, { body, session });
      stripe.sessions.set(session.id, session);
      await stripe.after(session);
      return Response.json(session);
    }
    const found = (group === "charges" ? stripe.charges : stripe.sessions).get(
      group === "charges" ? id : url.pathname.split("/")[4],
    );
    return found
      ? Response.json(found)
      : Response.json({ error: {} }, { status: 404 });
  };
  /** The buyer finishes Stripe's page. */
  stripe.complete = (
    session,
    { paid = true, tax = 1650, to = address } = {},
  ) => {
    const n = session.id.split("_").pop();
    Object.assign(session, {
      status: "complete",
      payment_status: paid ? "paid" : "unpaid",
      payment_intent: `pi_${n}`,
      amount_total: session.unit + session.shipping + tax,
      total_details: { amount_tax: tax, amount_shipping: session.shipping },
      automatic_tax: { enabled: true, status: "complete" },
      customer_details: { email: "buyer@example.com", name: "Test Buyer" },
      collected_information: {
        shipping_details: { name: "Test Buyer", address: to },
      },
    });
    stripe.charges.set(`ch_${n}`, {
      id: `ch_${n}`,
      object: "charge",
      livemode: stripe.live,
      payment_intent: `pi_${n}`,
      metadata: session.metadata,
      amount: session.amount_total,
      amount_refunded: 0,
      disputed: false,
    });
    return `ch_${n}`;
  };
  return stripe;
}

export async function shop({ settings = ready, stock = 2, product = {} } = {}) {
  const pg = await database();
  // One connection stands in for many, so each call finishes before the next starts.
  let queue = Promise.resolve();
  const as = (role, sql, params = []) =>
    (queue = queue
      .catch(() => {})
      .then(() =>
        pg.transaction(async (tx) => {
          await tx.exec(
            role === "owner"
              ? `set local request.jwt.claim.sub='${owner}'; set local role authenticated`
              : `set local role ${role}`,
          );
          return tx.query(sql, params);
        }),
      ));
  const call = async (role, name, args = {}) => {
    const keys = Object.keys(args);
    const list = keys.map((k, i) => `${k} => $${i + 1}`).join();
    const { rows } = await as(
      role,
      `select public.${name}(${list}) as result`,
      keys.map((k) => args[k]),
    );
    return rows[0].result === "" ? null : rows[0].result;
  };
  const supabase = {
    rpc: async (name, args) => {
      try {
        return { data: await call("service_role", name, args), error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  };
  const set = (values) => {
    const keys = Object.keys(values);
    return as(
      "owner",
      `update public.store_settings set ${keys.map((k, i) => `${k}=$${i + 1}`)}`,
      keys.map((k) => values[k]),
    );
  };
  if (settings) await set(settings);
  const item = {
    kind: "poster",
    title: "Test poster",
    price_cents: 20000,
    stock,
    listed: true,
    image_url: "https://example.com/placeholder.webp",
    ...product,
  };
  const names = Object.keys(item);
  const { rows } = await as(
    "owner",
    `insert into public.store_products (${names}) values (${names.map((_, i) => `$${i + 1}`)}) returning id`,
    names.map((n) => item[n]),
  );
  const id = rows[0].id;

  const stripe = fakeStripe();
  const state = { secrets: storeSecrets((n) => env[n]), owner: false };
  const checks = [];
  const deps = () => ({
    supabase,
    secrets: state.secrets,
    request: (...args) => stripe.request(...args),
  });
  const buy = async (body = {}, { origin = site, ip = "203.0.113.9" } = {}) => {
    const response = await checkoutHandler({
      ...deps(),
      cors: () => ({ "Cache-Control": "no-store" }),
      origins: [site, "http://127.0.0.1:5173"],
      isOwner: async () => state.owner,
      turnstileSecret: state.turnstile ?? "fixture",
      verify: async (token) => {
        checks.push(token);
        return token === "human" ? "ok" : "rejected";
      },
    })(
      new Request("http://localhost/store-checkout", {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-forwarded-for": ip,
        },
        body: JSON.stringify({
          product: id,
          request_key: randomUUID(),
          token: "human",
          ...body,
        }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  let events = 0;
  const deliver = async (event, { secret, signature, raw, at } = {}) => {
    const text = raw ?? JSON.stringify(event);
    const response = await webhookHandler({
      ...deps(),
      ...(at && { now: () => at }),
    })(
      new Request("http://localhost/stripe-webhook", {
        method: "POST",
        headers: {
          "stripe-signature":
            signature ??
            sign(
              text,
              secret ??
                env[
                  `STRIPE_STORE_${stripe.live ? "LIVE" : "TEST"}_WEBHOOK_SECRET`
                ],
              at,
            ),
        },
        body: text,
      }),
    );
    return { status: response.status, ...(await response.json()) };
  };
  const event = (type, object, id = `evt_${++events}`) => ({
    id,
    object: "event",
    type,
    livemode: stripe.live,
    // Only a pointer. The handler must fetch the real object rather than trust this copy.
    data: { object: structuredClone(object) },
  });
  return {
    pg,
    as,
    call,
    set,
    stripe,
    state,
    checks,
    buy,
    deliver,
    event,
    product: id,
    send: (type, object) => deliver(event(type, object)),
    stock: async () =>
      (await as("owner", "select stock from store_products where id=$1", [id]))
        .rows[0].stock,
    orders: async () =>
      (await as("owner", "select * from store_orders order by created_at, id"))
        .rows,
    session: () => [...stripe.sessions.values()].at(-1),
  };
}
