import test from "node:test";
import assert from "node:assert/strict";
import { env, shop, sign } from "./store-fixture.js";
import { verifySignature } from "../supabase/functions/_shared/stripe.js";
import { readinessHandler } from "../supabase/functions/store-readiness/handler.js";
import { storeSecrets } from "../supabase/functions/_shared/stripe.js";

const bytes = (text) => new TextEncoder().encode(text);

test("signatures follow Stripe's scheme and reject anything altered, old or unsigned", async () => {
  const secret = env.STRIPE_STORE_LIVE_WEBHOOK_SECRET;
  const now = Date.parse("2026-12-24T12:00:00Z");
  const raw = '{"id":"evt_1","note":"héllo"}';
  const good = sign(raw, secret, now);
  const check = (header, body = raw, at = now, key = secret) =>
    verifySignature(bytes(body), header, key, { now: at });
  assert.equal(await check(good), true);
  const [t, v1] = good.split(",");
  // Extra debugging entries, unknown schemes and a second signature after a secret is rolled.
  assert.equal(
    await check(
      `${t},v1=${"0".repeat(64)},${v1},v0=abc,secret=whsec_x,destination=we_1,payload=ff`,
    ),
    true,
  );
  assert.equal(await check(good, raw + " "), false);
  assert.equal(await check(good, raw, now + 301000), false);
  assert.equal(await check(good, raw, now - 301000), false);
  assert.equal(await check(good, raw, now + 299000), true);
  assert.equal(await check(good, raw, now, "whsec_other"), false);
  assert.equal(await check(good, raw, now, ""), false);
  for (const header of [
    null,
    "",
    t,
    v1,
    `${t},${v1.replace("v1", "v0")}`,
    `t=${Number(t.slice(2)) + 1},${v1}`,
    `${t},v1=zz`,
  ])
    assert.equal(await check(header), false, String(header));
});

test("unsigned, cross-mode and unrelated events change nothing", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  await s.buy();
  const session = s.session();
  s.stripe.complete(session);
  const event = s.event("checkout.session.completed", session);
  const raw = JSON.stringify(event);
  assert.equal((await s.deliver(event, { signature: "" })).status, 400);
  assert.equal((await s.deliver(event, { secret: "whsec_wrong" })).status, 400);
  assert.equal(
    (
      await s.deliver(event, {
        raw: raw + "\n",
        signature: sign(raw, env.STRIPE_STORE_LIVE_WEBHOOK_SECRET),
      })
    ).status,
    400,
  );
  // Signed with the sandbox secret, a "live" event is refused.
  assert.equal(
    (await s.deliver(event, { secret: env.STRIPE_STORE_TEST_WEBHOOK_SECRET }))
      .status,
    400,
  );
  assert.equal((await s.send("invoice.paid", session)).result, "ignored");
  assert.equal(
    (await s.send("checkout.session.completed", { ...session, metadata: {} }))
      .result,
    "ignored",
  );
  assert.equal((await s.orders())[0].status, "pending");

  const { secrets } = s.state;
  s.state.secrets = storeSecrets(() => "");
  assert.equal((await s.deliver(event)).status, 503);
  s.state.secrets = secrets;
  s.stripe.before = async () => new Response("private", { status: 500 });
  assert.deepEqual(await s.deliver(event), { status: 500, result: "retry" });
  s.stripe.before = async () => {};
  assert.equal((await s.deliver(event)).result, "paid", "Stripe's retry works");
});

test("the event's own copy is never trusted, only what Stripe says now", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  await s.buy();
  const session = s.session();
  const claimed = {
    ...session,
    status: "complete",
    payment_status: "paid",
    amount_total: 1,
  };
  assert.equal(
    (await s.send("checkout.session.completed", claimed)).result,
    "unchanged",
  );
  assert.equal((await s.orders())[0].status, "pending");
});

test("slow bank payments wait, and late or reordered events can't undo newer ones", async (t) => {
  const s = await shop({ stock: 3 });
  t.after(() => s.pg.close());
  const start = async () => {
    await s.buy();
    return s.session();
  };
  const status = async () => (await s.orders()).at(-1).status;

  const slow = await start();
  s.stripe.complete(slow, { paid: false });
  assert.equal(
    (await s.send("checkout.session.completed", slow)).result,
    "processing",
  );
  assert.equal(await s.stock(), 2);
  slow.payment_status = "paid";
  assert.equal(
    (await s.send("checkout.session.async_payment_succeeded", slow)).result,
    "paid",
  );
  await s.send("checkout.session.expired", slow);
  assert.equal(await status(), "paid");

  const failing = await start();
  s.stripe.complete(failing, { paid: false });
  assert.equal(
    (await s.send("checkout.session.async_payment_failed", failing)).result,
    "failed",
  );
  assert.equal(await s.stock(), 2);
  // "completed" arrives after the failure and must not revive the order.
  await s.send("checkout.session.completed", failing);
  assert.equal(await status(), "failed");
  assert.equal(await s.stock(), 2);

  // A refund that arrives before the payment is recorded is asked for again.
  const early = await start();
  const charge = s.stripe.complete(early);
  s.stripe.charges.get(charge).amount_refunded = 100;
  const refund = s.event("charge.refunded", s.stripe.charges.get(charge));
  t.mock.method(console, "error", () => {});
  assert.deepEqual(await s.deliver(refund), {
    status: 409,
    result: "not_ready",
  });
  await s.send("checkout.session.completed", early);
  const now = Date.now();
  assert.equal((await s.deliver(refund, { at: now })).result, "updated");
  // An older answer about the same charge arrives last.
  s.stripe.charges.get(charge).amount_refunded = 0;
  await s.deliver(s.event("refund.updated", { object: "refund", charge }), {
    at: now - 60000,
  });
  assert.equal((await s.orders()).at(-1).refunded_cents, 100);
});

test("money that arrives unexpectedly is recorded, flagged and held back from shipping", async (t) => {
  const s = await shop({ stock: 1 });
  t.after(() => s.pg.close());
  const ship = (id) =>
    s.call("owner", "set_store_shipment", { p_order: id, p_shipped: true });
  // Expired here, sold to someone else, then paid after all.
  await s.buy();
  const late = s.session();
  late.status = "expired";
  await s.send("checkout.session.expired", late);
  await s.buy();
  const other = s.session();
  s.stripe.complete(other);
  await s.send("checkout.session.completed", other);
  s.stripe.complete(late);
  assert.equal(
    (await s.send("checkout.session.async_payment_succeeded", late)).result,
    "paid",
  );
  const flagged = (await s.orders()).find(
    (o) => o.stripe_session_id === late.id,
  );
  assert.deepEqual(flagged.review, ["oversold"]);
  assert.equal(await s.stock(), 0);
  await assert.rejects(ship(flagged.id), { code: "P0001" });
  await s.call("owner", "clear_store_review", { p_order: flagged.id });
  await ship(flagged.id);

  await s.as("owner", "update store_products set stock=5");
  await s.buy();
  const odd = s.session();
  s.stripe.complete(odd, { to: { country: "FR", city: "Paris" } });
  odd.amount_total -= 500;
  odd.automatic_tax.status = "failed";
  await s.send("checkout.session.completed", odd);
  const order = (await s.orders()).find((o) => o.stripe_session_id === odd.id);
  assert.deepEqual(order.review, ["amount", "tax", "address"]);
  await s.call("owner", "clear_store_review", { p_order: order.id });
  const charge = s.stripe.charges.get(`ch_${odd.id.split("_").pop()}`);
  charge.disputed = true;
  await s.send("charge.dispute.created", {
    object: "dispute",
    charge: charge.id,
  });
  await assert.rejects(ship(order.id), { code: "P0001" });
});

test("a payment that beats the saved checkout is kept", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  s.stripe.after = async (session) => {
    s.stripe.complete(session);
    assert.equal(
      (await s.send("checkout.session.completed", session)).result,
      "paid",
    );
  };
  assert.equal((await s.buy()).status, 200);
  const [order] = await s.orders();
  assert.equal(order.status, "paid");
  assert.equal(order.stripe_session_id, s.session().id);
});

test("the setup check is owner-only and reports presence, never values", async () => {
  const calls = [];
  const check = async (mode, { allowed = true, read = (n) => env[n] } = {}) => {
    const response = await readinessHandler({
      cors: () => ({}),
      isOwner: async () => allowed,
      secrets: storeSecrets(read),
      turnstileSecret: "",
      request: async (url, options) => {
        calls.push([options.method, new URL(url).pathname]);
        const live = options.headers.Authorization.includes("live");
        return url.includes("settings")
          ? Response.json({
              livemode: live,
              status: "active",
              head_office: "private",
            })
          : Response.json({
              data: [
                {
                  livemode: live,
                  country: "US",
                  country_options: { us: { state: "TX" } },
                },
                { livemode: live, country: "GB", country_options: { gb: {} } },
              ],
            });
      },
    })(
      new Request("http://localhost", {
        method: "POST",
        body: JSON.stringify({ mode }),
      }),
    );
    return { status: response.status, text: await response.text() };
  };
  assert.equal((await check("live", { allowed: false })).status, 403);
  assert.equal((await check("off")).status, 400);
  assert.equal(calls.length, 0);
  const { text } = await check("live");
  assert.deepEqual(JSON.parse(text), {
    mode: "live",
    key: "ok",
    webhook: "ok",
    turnstile: false,
    tax: "active",
    registrations: ["US-TX", "GB"],
  });
  assert.doesNotMatch(text, /rk_|whsec|private/);
  assert.ok(calls.every(([method]) => method === "GET"));
  const wrong = JSON.parse(
    (await check("live", { read: () => "sk_live_fixture" })).text,
  );
  assert.deepEqual([wrong.key, wrong.webhook], ["invalid", "invalid"]);
});
