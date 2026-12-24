import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { outsider } from "./database-fixture.js";
import { ready, shop } from "./store-fixture.js";
import { sample, validateSite } from "../src/model.js";
import {
  charityOwed,
  defaultSettings,
  extraCosts,
  money,
  orderMessage,
  parseMoney,
  storeBlockers,
} from "../src/store-model.js";

test("visitors and other accounts can't read or change orders, settings or donations", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  await s.buy();
  s.stripe.complete(s.session());
  await s.send("checkout.session.completed", s.session());
  const [order] = await s.orders();
  const denied = { code: "42501" };
  for (const table of [
    "store_orders",
    "store_settings",
    "store_events",
    "store_donations",
    "store_products",
  ])
    await assert.rejects(s.as("anon", `select * from ${table}`), denied);
  const uuid = `'${order.id}'::uuid`;
  const internal = [
    "store_mode()",
    `return_store_stock(${uuid})`,
    `reserve_store_order(${uuid},${uuid},true,'x')`,
    `save_store_session(${uuid},'x','y')`,
    `fail_store_order(${uuid})`,
    `apply_store_session('e','t',true,'{}')`,
    `apply_store_charge('e','t',true,'{}',now())`,
  ];
  for (const role of ["anon", "owner"])
    for (const call of internal)
      await assert.rejects(s.as(role, `select public.${call}`), denied, call);
  for (const call of [
    `set_store_shipment(${uuid},true)`,
    `clear_store_review(${uuid})`,
    "store_charity()",
  ])
    await assert.rejects(s.as("anon", `select public.${call}`), denied);
  // The owner reads orders but can't rewrite them or forge a payment.
  for (const sql of [
    "update store_orders set status='paid'",
    "delete from store_orders",
    "select * from store_events",
  ])
    await assert.rejects(s.as("owner", sql), denied);

  await s.pg.exec(
    `reset role; set request.jwt.claim.sub='${outsider}'; set role authenticated`,
  );
  for (const table of ["store_orders", "store_settings", "store_donations"])
    assert.deepEqual((await s.pg.query(`select * from ${table}`)).rows, []);
  assert.equal(
    (await s.pg.query("update store_settings set mode='off'")).affectedRows,
    0,
  );
  for (const call of [`set_store_shipment(${uuid},true)`, "store_charity()"])
    await assert.rejects(s.pg.query(`select public.${call}`), denied);
  await assert.rejects(
    s.pg.query(
      "insert into store_donations(donated_on,amount_cents,recipient) values(now(),1,'x')",
    ),
    denied,
  );
  await s.pg.exec("reset role; reset request.jwt.claim.sub");

  // The public catalog and return page carry nothing private.
  const text = JSON.stringify([
    await s.call("anon", "get_store"),
    await s.call("anon", "get_store_order", { p_token: order.token }),
  ]);
  assert.doesNotMatch(text, /buyer|Austin|cs_live|pi_|token|"stock"/);
  assert.equal(
    await s.call("anon", "get_store_order", { p_token: order.id }),
    null,
  );
  // Removing a product keeps its sales history.
  await s.as("owner", "delete from store_products");
  assert.equal((await s.orders())[0].title, "Test poster");
});

test("donations are recorded against real sales, and no charity is ever assumed", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  assert.equal((await s.call("anon", "get_store")).charity, null);
  await assert.rejects(s.set({ charity_public: true }), { code: "23514" });
  await s.set({ charity_name: "Example Charity", charity_public: true });
  assert.deepEqual((await s.call("anon", "get_store")).charity, {
    name: "Example Charity",
    bps: 1000,
  });
  for (const tax of [1650, 0]) {
    await s.buy();
    s.stripe.complete(s.session(), { tax });
    await s.send("checkout.session.completed", s.session());
  }
  const charge = s.stripe.charges.get("ch_1");
  charge.amount_refunded = 3333;
  await s.send("charge.refunded", charge);
  await s.as(
    "owner",
    "insert into store_donations(donated_on,amount_cents,recipient) values('2026-12-24',1500,'Example Charity')",
  );
  const totals = await s.call("owner", "store_charity");
  const orders = await s.orders();
  assert.equal(
    totals.accrued,
    orders.reduce((sum, o) => sum + charityOwed(o), 0),
    "the admin and the database agree to the cent",
  );
  assert.equal(totals.donated, 1500);
});

test("the admin's checklist matches the rules the database enforces", async (t) => {
  const s = await shop({ settings: null });
  t.after(() => s.pg.close());
  const cases = [
    {},
    ...["off", "test", "live"].map((mode) => ({ ...ready, mode })),
  ];
  for (const name of Object.keys(ready))
    if (name !== "mode") {
      cases.push({ ...ready, [name]: defaultSettings[name] });
      cases.push({
        ...ready,
        mode: "test",
        tax_confirmed_mode: "test",
        [name]: defaultSettings[name],
      });
    }
  for (const values of cases) {
    const settings = { ...defaultSettings, ...values };
    await s.set(settings);
    const { rows } = await s.pg.query(
      "select public.store_blockers(s) as list from public.store_settings s",
    );
    assert.deepEqual(rows[0].list, storeBlockers(settings));
  }
  for (const bad of [
    { mode: "open" },
    { ship_countries: ["usa"] },
    { ship_countries: ["US", null] },
    { shipping_cents: -1 },
    { tax_code: "99999999" },
    { charity_bps: 10001 },
    { support_email: "nope" },
  ])
    await assert.rejects(s.set(bad), { code: "23514" });
});

test("money and order wording", () => {
  assert.equal(money(20000), "$200");
  assert.equal(money(1250), "$12.50");
  assert.equal(parseMoney("200"), 20000);
  assert.equal(parseMoney("$12.5"), 1250);
  for (const bad of ["", "1,000", "12.345", "-5", "1e3", "abc"])
    assert.equal(parseMoney(bad), null, bad);
  assert.equal(
    extraCosts({ shipping_cents: 0, tax_behavior: "inclusive" }),
    "Free shipping, tax included",
  );
  const order = { title: "Print", livemode: true, status: "pending" };
  assert.match(orderMessage(order, true)[1], /Nothing was charged/);
  assert.doesNotMatch(orderMessage(order, false).join(), /Thank you|confirmed/);
  assert.match(orderMessage({ ...order, status: "paid" }).join(), /confirmed/);
});

test("the prerendered page shows glass, never products, and stays valid without the shop", async (t) => {
  const server = await createServer({
    configFile: false,
    envFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: "custom",
  });
  t.after(() => server.close());
  const { render } = await server.ssrLoadModule("/src/ssr.jsx");
  const site = structuredClone(sample);
  const original = render(site);
  site.profile.storeOpen = true;
  validateSite(site);
  assert.equal(
    render(site),
    original,
    "an open shop adds nothing until loaded",
  );
  site.profile.storeTeaser = true;
  const teaser = render(site);
  site.profile.storeOpen = false;
  assert.equal(render(site), teaser);
  const section = teaser.match(
    /<section class="store-teaser".*?<\/section>/,
  )[0];
  assert.equal(section.match(/class="glass-blob /g).length, 5);
  assert.doesNotMatch(section, /<img|<svg|url\(/);
  site.profile.storeOpen = "yes";
  assert.throws(() => validateSite(site), /shop/);
});
