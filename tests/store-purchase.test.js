import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { shop } from "./store-fixture.js";

test("a $200 poster goes from checkout to paid, shipped and refunded, with 10% tracked", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  // Whatever the browser claims about money is ignored.
  const { status, body } = await s.buy({
    price_cents: 1,
    unit_amount: 1,
    shipping_cents: 0,
    livemode: false,
  });
  assert.equal(status, 200);
  assert.equal(body.url, "https://checkout.stripe.com/c/pay/1");
  assert.equal(await s.stock(), 1, "one copy is held");

  const [{ key, params }] = s.stripe.creates;
  let [order] = await s.orders();
  assert.equal(key, `store-order-${order.id}`);
  const sent = Object.fromEntries(params);
  assert.equal(sent.mode, "payment");
  assert.equal(sent["line_items[0][price_data][unit_amount]"], "20000");
  assert.equal(sent["line_items[0][price_data][currency]"], "usd");
  assert.equal(sent["line_items[0][price_data][tax_behavior]"], "exclusive");
  assert.equal(
    sent["line_items[0][price_data][product_data][tax_code]"],
    "txcd_99999999",
  );
  assert.equal(sent["automatic_tax[enabled]"], "true");
  assert.equal(sent["shipping_address_collection[allowed_countries][0]"], "US");
  assert.equal(sent["shipping_address_collection[allowed_countries][1]"], "CA");
  assert.equal(
    sent["shipping_options[0][shipping_rate_data][fixed_amount][amount]"],
    "1200",
  );
  assert.equal(sent.success_url, `https://cherylxxw.com/?order=${order.token}`);
  assert.ok(
    !Object.keys(sent).some((k) => k.startsWith("payment_method_types")),
  );

  const session = s.session();
  const charge = s.stripe.complete(session);
  const paid = s.event("checkout.session.completed", session);
  assert.deepEqual(await s.deliver(paid), { status: 200, result: "paid" });
  assert.equal((await s.deliver(paid)).result, "duplicate");
  assert.equal(
    (await s.send("checkout.session.completed", session)).result,
    "unchanged",
    "a second event about the same payment changes nothing",
  );
  [order] = await s.orders();
  assert.equal(order.status, "paid");
  assert.equal(order.unit_cents, 20000);
  assert.equal(order.charity_cents, 2000);
  assert.equal(order.tax_cents, 1650);
  assert.equal(order.total_cents, 22850);
  assert.equal(order.email, "buyer@example.com");
  assert.equal(order.ship_address.city, "Austin");
  assert.deepEqual(order.review, []);
  assert.equal(await s.stock(), 1, "stock is taken once");

  const ship = (shipped = true) =>
    s.call("owner", "set_store_shipment", {
      p_order: order.id,
      p_shipped: shipped,
      p_tracking: " TRACK1 ",
    });
  await ship();
  const first = (await s.orders())[0];
  assert.equal(first.tracking, "TRACK1");
  await ship();
  assert.deepEqual((await s.orders())[0].shipped_at, first.shipped_at);
  assert.deepEqual(
    await s.call("anon", "get_store_order", { p_token: order.token }),
    { title: "Test poster", livemode: true, shipped: true, status: "paid" },
  );

  const charity = async () => (await s.call("owner", "store_charity")).accrued;
  assert.equal(await charity(), 2000);
  const stored = s.stripe.charges.get(charge);
  stored.amount_refunded = 11425;
  assert.equal(
    (await s.send("refund.updated", { object: "refund", charge })).result,
    "updated",
  );
  assert.equal(await charity(), 1000, "half refunded, half owed");
  stored.amount_refunded = 22850;
  await s.send("charge.refunded", stored);
  [order] = await s.orders();
  assert.equal(order.status, "refunded");
  assert.equal(await charity(), 0);
  assert.equal(await s.stock(), 1, "refunds don't restock on their own");
  // A refund can fail later, which puts the money back.
  stored.amount_refunded = 0;
  await s.send("refund.failed", { object: "refund", charge });
  assert.equal((await s.orders())[0].status, "paid");
});

test("retries and double taps never create a second order or take a second copy", async (t) => {
  const s = await shop({ stock: 5 });
  t.after(() => s.pg.close());
  const request_key = randomUUID();
  const taps = await Promise.all([
    s.buy({ request_key }),
    s.buy({ request_key }),
    s.buy({ request_key }),
  ]);
  assert.deepEqual(new Set(taps.map((r) => r.body.url)).size, 1);
  assert.equal((await s.orders()).length, 1);
  assert.equal(await s.stock(), 4);
  assert.equal(new Set(s.stripe.creates.map((c) => c.key)).size, 1);

  // The connection drops after Stripe made the session. Trying again must find it.
  const lost = randomUUID();
  s.stripe.after = async () => {
    s.stripe.after = async () => {};
    throw Error("socket closed");
  };
  assert.deepEqual(await s.buy({ request_key: lost }), {
    status: 502,
    body: { error: "retry" },
  });
  assert.equal(await s.stock(), 3, "the outcome is unknown, so keep the hold");
  // Settings changed in between must not change the repeated request.
  await s.set({ shipping_cents: 9900, tax_behavior: "inclusive" });
  assert.equal((await s.buy({ request_key: lost })).status, 200);
  const [a, b] = s.stripe.creates.slice(-2);
  assert.equal(a.key, b.key);
  assert.equal(a.params.toString(), b.params.toString());
  assert.equal(s.stripe.sessions.size, 2);
  assert.equal(await s.stock(), 3);

  // A finished purchase can't be reopened, and a key can't be reused for something else.
  s.stripe.complete(s.session());
  await s.send("checkout.session.completed", s.session());
  assert.equal((await s.buy({ request_key: lost })).body.error, "restart");
  assert.equal(
    (await s.buy({ request_key: lost, product: randomUUID() })).body.error,
    "conflict",
  );
});

test("the last copy sells once, and a refused or expired checkout gives it back once", async (t) => {
  const s = await shop({ stock: 1 });
  t.after(() => s.pg.close());
  const remaining = async () =>
    (await s.call("anon", "get_store")).products[0].remaining;
  assert.equal(await remaining(), 1);
  const both = await Promise.all([s.buy(), s.buy()]);
  assert.equal(await remaining(), 0);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(both.find((r) => r.status === 409).body.error, "unavailable");

  const session = s.session();
  session.status = "expired";
  const event = s.event("checkout.session.expired", session);
  assert.equal((await s.deliver(event)).result, "expired");
  assert.equal((await s.deliver(event)).result, "duplicate");
  assert.equal(
    (await s.send("checkout.session.expired", session)).result,
    "unchanged",
  );
  assert.equal(await s.stock(), 1);

  assert.equal(await remaining(), 1);

  // Even called directly, an order has only one copy to give back.
  await s.pg.query("select return_store_stock(id) from store_orders");
  assert.equal(await s.stock(), 1);

  const errors = t.mock.method(console, "error", () => {});
  s.stripe.before = async () =>
    Response.json(
      { error: { code: "bad", param: "x", message: "private detail" } },
      { status: 400 },
    );
  const refused = await s.buy();
  assert.deepEqual(refused, { status: 503, body: { error: "unavailable" } });
  assert.doesNotMatch(
    JSON.stringify(errors.mock.calls.map((c) => c.arguments)),
    /private|rk_|buyer/,
  );
  assert.equal(await s.stock(), 1);
  for (const status of [500, 429, 409]) {
    s.stripe.before = async () => Response.json({ error: {} }, { status });
    assert.equal((await s.buy()).body.error, "retry");
    assert.equal(await s.stock(), 0, "unknown outcomes keep the hold");
    // Its time runs out without a session, so the next buyer frees it.
    await s.pg.exec(
      "update store_orders set expires_at=now()-interval '11 minutes' where status='pending'",
    );
    s.stripe.before = async () => {};
    const next = await s.buy();
    assert.equal(next.status, 200);
    s.session().status = "expired";
    await s.send("checkout.session.expired", s.session());
    assert.equal(await s.stock(), 1);
  }
});

test("the shop stays closed until every detail is set, and never sells without a webhook", async (t) => {
  const s = await shop({ settings: null });
  t.after(() => s.pg.close());
  const closed = { status: 409, body: { error: "closed" } };
  assert.deepEqual(await s.buy(), closed, "closed by default");
  const { ready } = await import("./store-fixture.js");
  const missing = {
    ship_countries: [],
    shipping_cents: null,
    tax_behavior: null,
    tax_code: null,
    tax_confirmed_mode: null,
    support_email: null,
    returns_policy: null,
  };
  for (const [name, value] of Object.entries(missing)) {
    await s.set({ ...ready, [name]: value });
    assert.deepEqual(await s.buy(), closed, `${name} is required`);
    assert.equal(await s.call("anon", "get_store"), null);
  }
  await s.set({ ...ready, tax_confirmed_mode: "test" });
  assert.deepEqual(await s.buy(), closed, "sandbox tax setup isn't live setup");
  await s.set(ready);

  const { secrets } = s.state;
  for (const live of [
    { ...secrets.live, webhook: "" },
    { ...secrets.live, key: "" },
    { ...secrets.live, key: "rk_test_fixture" },
    { ...secrets.live, key: "sk_live_fixture" },
  ]) {
    s.state.secrets = { ...secrets, live };
    assert.equal((await s.buy()).body.error, "not_configured");
  }
  s.state.secrets = secrets;
  s.state.turnstile = "";
  assert.equal((await s.buy()).body.error, "not_configured");
  s.state.turnstile = "fixture";
  assert.equal((await s.buy({ token: "robot" })).body.error, "check_failed");
  assert.equal((await s.buy({ token: "" })).status, 400);
  assert.equal(
    (await s.buy({}, { origin: "https://evil.example" })).status,
    403,
  );
  assert.equal(
    (await s.buy({}, { origin: "http://127.0.0.1:5173" })).status,
    403,
  );
  assert.equal((await s.buy({ product: "1 or 1=1" })).status, 400);
  assert.equal((await s.orders()).length, 0);
  assert.equal(await s.stock(), 2);
  assert.equal(s.stripe.creates.length, 0);
  assert.equal((await s.buy()).status, 200);

  // A visitor can't keep holding copies.
  await s.as("owner", "update store_products set stock=50");
  const results = [];
  for (let i = 0; i < 12; i++) results.push((await s.buy()).status);
  assert.ok(results.includes(429));
  assert.equal((await s.buy({}, { ip: "198.51.100.7" })).status, 200);
});

test("the sandbox shop is only for the owner and never counts as real money", async (t) => {
  const { ready } = await import("./store-fixture.js");
  const s = await shop({
    settings: { ...ready, mode: "test", tax_confirmed_mode: "test" },
    product: { image_url: null },
  });
  t.after(() => s.pg.close());
  s.stripe.live = false;
  assert.equal(await s.call("anon", "get_store"), null);
  assert.equal((await s.buy()).body.error, "closed");
  s.state.owner = true;
  assert.equal(
    (await s.call("owner", "get_store")).products[0].status,
    "available",
  );
  assert.equal(
    (await s.buy({ token: undefined }, { origin: "http://127.0.0.1:5173" }))
      .status,
    200,
  );
  assert.deepEqual(s.checks, []);
  s.stripe.complete(s.session());
  assert.equal(
    (await s.send("checkout.session.completed", s.session())).result,
    "paid",
  );
  const totals = await s.call("owner", "store_charity");
  assert.deepEqual(totals, { accrued: 0, test_accrued: 2000, donated: 0 });

  // Going live needs its own tax confirmation, a photo and live credentials.
  await s.set({ mode: "live" });
  assert.equal((await s.buy()).body.error, "closed");
  await s.set({ tax_confirmed_mode: "live" });
  s.stripe.live = true;
  const store = await s.call("anon", "get_store");
  assert.equal(store.products[0].status, "coming_soon");
  assert.equal(store.products[0].remaining, null);
  assert.equal((await s.buy()).body.error, "unavailable");
});

test("sizes reserve independently, snapshot their costs, and keep them private", async (t) => {
  const s = await shop({
    product: { size_label: "18 × 24 in", print_cost_cents: 2750 },
  });
  t.after(() => s.pg.close());
  const other = await s.as(
    "owner",
    `insert into store_products (kind,title,print_group,image_url,size_label,stock,price_cents,print_cost_cents,listed)
    select kind,title,print_group,image_url,'8 × 10 in',1,4900,825,true from store_products returning id`,
  );
  const id = other.rows[0].id;
  const catalog = await s.call("anon", "get_store");
  assert.equal(catalog.products.length, 2);
  assert.equal(
    catalog.products[0].print_group,
    catalog.products[1].print_group,
  );
  assert.doesNotMatch(JSON.stringify(catalog), /print_cost/);
  assert.equal((await s.buy({ product: id, print_cost_cents: 1 })).status, 200);
  assert.equal(await s.stock(), 2);
  assert.equal(
    (await s.call("anon", "get_store")).products.find((p) => p.id === id)
      .remaining,
    0,
  );
  await s.as("owner", "update store_products set print_cost_cents=999");
  const [o] = await s.orders();
  assert.equal(o.print_cost_cents, 825);
  assert.equal(o.unit_cents, 4900);
  assert.equal(
    s.stripe.creates[0].params.get(
      "line_items[0][price_data][product_data][name]",
    ),
    "Test poster · 8 × 10 in",
  );
  assert.doesNotMatch(
    JSON.stringify(
      await s.call("anon", "get_store_order", { p_token: o.token }),
    ),
    /print_cost/,
  );
});
