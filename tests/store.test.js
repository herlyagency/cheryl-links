import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { sample, validateSite } from "../src/model.js";
import { database, owner, outsider } from "./database-fixture.js";
import { catalogHandler } from "../supabase/functions/store-catalog/handler.js";

test("only the owner can manage drafts, and publishing exposes only the teaser", async (t) => {
  const pg = await database();
  t.after(() => pg.close());
  const login = (id) =>
    pg.exec(
      `reset role; set request.jwt.claim.sub='${id}'; set role authenticated`,
    );
  const read = async () =>
    (await pg.query("select get_public_site() as site")).rows[0].site;
  const publish = () => pg.query("select publish_site()");
  const setFlag = (value) =>
    pg.query(
      "update site_drafts set config=jsonb_set(config,'{profile,storeTeaser}',$1::jsonb) returning id",
      [JSON.stringify(value)],
    );
  const add = (kind, title, price = null) =>
    pg.query(
      "insert into store_products (kind,title,test_price_id) values ($1,$2,$3) returning *",
      [kind, title, price],
    );

  await login(owner);
  await publish();
  const original = await read();
  assert.equal(original.profile.storeTeaser, undefined);
  for (const invalid of [null, "true", 1, { enabled: true }])
    await assert.rejects(setFlag(invalid), { code: "23514" });
  for (const args of [
    ["shirt", "Gift"],
    ["photo", " "],
    ["photo", "x".repeat(81)],
    ["photo", "Line\nbreak"],
    ["poster", "Gift", "bad-id"],
  ])
    await assert.rejects(add(...args), { code: "23514" });

  const item = (await add("photo", "Unreleased print")).rows[0];
  assert.equal(item.test_price_id, null);
  await pg.query(
    "update store_products set kind='poster',test_price_id='price_demo' where id=$1",
    [item.id],
  );
  await assert.rejects(add("photo", "Duplicate", "price_demo"), {
    code: "23505",
  });
  await setFlag(true);
  assert.deepEqual(await read(), original, "draft is private");
  await publish();
  await pg.exec("reset role; set role anon");
  const expected = structuredClone(original);
  expected.profile.storeTeaser = true;
  assert.deepEqual(await read(), expected);
  for (const query of [
    "select * from store_products",
    "delete from store_products",
    "update store_products set title='Other'",
  ])
    await assert.rejects(pg.query(query), { code: "42501" });
  await assert.rejects(add("poster", "Other"), { code: "42501" });
  await assert.rejects(setFlag(false), { code: "42501" });
  await assert.rejects(publish(), { code: "42501" });

  await login(outsider);
  assert.deepEqual((await pg.query("select * from store_products")).rows, []);
  await assert.rejects(add("poster", "Other"), { code: "42501" });
  assert.equal(
    (await pg.query("update store_products set title='Other'")).affectedRows,
    0,
  );
  assert.equal((await pg.query("delete from store_products")).affectedRows, 0);
  assert.equal((await setFlag(false)).affectedRows, 0);
  await assert.rejects(publish(), { code: "42501" });
  assert.deepEqual(await read(), expected);

  await login(owner);
  assert.deepEqual((await pg.query("select * from store_products")).rows, [
    { ...item, kind: "poster", test_price_id: "price_demo" },
  ]);
  await setFlag(false);
  assert.deepEqual(await read(), expected);
  await publish();
  expected.profile.storeTeaser = false;
  assert.deepEqual(await read(), expected);
  assert.equal((await pg.query("delete from store_products")).affectedRows, 1);
});

test("prerender keeps old snapshots unchanged and the opt-in preview has no actions", async (t) => {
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
  assert.doesNotMatch(original, /store-teaser|Coming Soon/);
  for (const value of [false, null, 1, "true"]) {
    site.profile.storeTeaser = value;
    if (value !== false)
      assert.throws(() => validateSite(site), /store teaser/);
    assert.equal(render(site), original);
  }
  site.profile.storeTeaser = true;
  validateSite(site);
  const html = render(site);
  const section = html.match(
    /<section class="store-teaser".*?<\/section>(?=<footer)/,
  )?.[0];
  assert.match(
    section,
    /<details><summary[^>]*>.*<\/summary>.*Coming Soon.*<\/details>/,
  );
  assert.doesNotMatch(section, /<a |<button|<img|stripe|price_|\$/i);
  assert.equal(html.replace(section, ""), original);
});

const product = {
  object: "product",
  name: "Demo print",
  active: true,
  livemode: false,
  metadata: { draft: "hidden" },
};
const price = {
  object: "price",
  id: "price_demo",
  active: true,
  type: "one_time",
  unit_amount: 1200,
  billing_scheme: "per_unit",
  livemode: false,
  product,
};
const list = (...data) => ({
  object: "list",
  url: "/v1/prices",
  data,
  has_more: false,
});
function check({
  key = "rk_test_fixture",
  allowed = true,
  method = "POST",
  request,
  readKey,
} = {}) {
  const handle = catalogHandler({
    cors: () => ({ "Cache-Control": "no-store" }),
    isOwner: async () => allowed,
    readKey: readKey || (() => key),
    request,
  });
  return handle(new Request("http://localhost/store-catalog", { method }));
}

test("catalog requires owner access before secrets and rejects anything but restricted test keys", async () => {
  let reads = 0,
    calls = 0;
  const fixture = {
    readKey: () => {
      reads++;
      return "rk_test_fixture";
    },
    request: async () => {
      calls++;
    },
  };
  assert.equal((await check({ ...fixture, allowed: false })).status, 403);
  assert.equal((await check({ ...fixture, method: "GET" })).status, 405);
  assert.equal((await check({ ...fixture, method: "OPTIONS" })).status, 200);
  assert.equal(reads, 0);
  for (const key of [
    "",
    "rk_live_fixture",
    "sk_test_fixture",
    "sk_live_fixture",
    "pk_test_fixture",
  ]) {
    const response = await check({ key, request: fixture.request });
    assert.deepEqual(await response.json(), {
      status: key ? "invalid" : "missing",
    });
  }
  assert.equal(calls, 0);
});

test("Stripe check makes one read and returns only eligible sandbox IDs and names", async () => {
  const response = await check({
    request: async (url, options) => {
      assert.equal(
        url.origin + url.pathname,
        "https://api.stripe.com/v1/prices",
      );
      assert.equal(options.method || "GET", "GET");
      assert.equal(options.headers.Authorization, "Bearer rk_test_fixture");
      assert.equal(options.redirect, "error");
      assert.equal(url.searchParams.get("expand[]"), "data.product");
      assert.equal(url.searchParams.get("type"), "one_time");
      return Response.json(
        list(
          price,
          { ...price, active: false },
          { ...price, type: "recurring" },
          { ...price, unit_amount: null },
          { ...price, unit_amount: 0 },
          { ...price, product: { ...product, active: false } },
        ),
      );
    },
  });
  assert.deepEqual(await response.json(), {
    status: "verified",
    prices: [{ id: price.id, name: product.name }],
    more: false,
  });
  assert.deepEqual(
    await (await check({ request: async () => Response.json(list()) })).json(),
    { status: "verified", prices: [], more: false },
  );
});

test("Stripe failures, malformed and live data never claim verification or echo secrets", async () => {
  for (const request of [
    async () => Response.json(list({ ...price, livemode: true })),
    async () =>
      Response.json(
        list({ ...price, product: { ...product, livemode: true } }),
      ),
    async () => Response.json({ data: [] }),
    async () => new Response("private", { status: 500 }),
    async () => {
      throw Error("private");
    },
  ])
    assert.deepEqual(await (await check({ request })).json(), {
      status: "unavailable",
    });
  const refused = await check({
    request: async () => new Response("private", { status: 403 }),
  });
  assert.deepEqual(await refused.json(), { status: "refused" });
});
