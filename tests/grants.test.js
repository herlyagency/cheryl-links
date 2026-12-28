import test from "node:test";
import assert from "node:assert/strict";
import { database, outsider, owner } from "./database-fixture.js";

// Everything a browser may touch. Anything not listed here must be refused.
const COLUMNS = {
  store_products: [
    "description",
    "image_url",
    "kind",
    "listed",
    "price_cents",
    "print_cost_cents",
    "size_label",
    "stock",
    "test_price_id",
    "title",
  ],
  store_settings: [
    "charity_bps",
    "charity_name",
    "charity_public",
    "mode",
    "returns_policy",
    "ship_countries",
    "shipping_cents",
    "support_email",
    "tax_behavior",
    "tax_code",
    "tax_confirmed_mode",
    "updated_at",
  ],
  store_donations: ["amount_cents", "donated_on", "recipient"],
};
const on = (table, verb) => COLUMNS[table].map((c) => `${table}.${c} ${verb}`);
const TABLES = {
  public: [],
  anon: [],
  authenticated: [
    "site_drafts select",
    "site_drafts update",
    "site_followers select",
    "store_donations delete",
    "store_donations select",
    "store_orders select",
    "store_products.print_group insert",
    "store_products delete",
    "store_products select",
    "store_settings select",
    ...on("store_donations", "insert"),
    ...on("store_products", "insert"),
    ...on("store_products", "update"),
    ...on("store_settings", "update"),
  ].sort(),
};
const VISITOR = [
  "get_follower_total",
  "get_public_site",
  "get_store",
  "get_store_order",
];
const FUNCTIONS = {
  public: [],
  anon: VISITOR,
  authenticated: [
    ...VISITOR,
    "age_gate_summary",
    "analytics_report",
    "analytics_summary",
    "clear_store_review",
    "is_owner",
    "publish_site",
    "set_store_shipment",
    "store_charity",
    "valid_destination",
    "validate_config",
  ].sort(),
  service_role: [
    "apply_store_charge",
    "apply_store_session",
    "claim_youtube_live_check",
    "fail_store_order",
    "get_follower_total",
    "get_gated_links",
    "get_public_site",
    "reserve_store_order",
    "save_store_session",
    "store_mode",
    "take_budget",
  ],
};
const denied = { code: "42501" };

for (const grants of ["strict", "legacy"])
  test(`a project with ${grants} defaults grants exactly what is needed`, async (t) => {
    const pg = await database(grants);
    t.after(() => pg.close());
    const granted = async (sql) => {
      const list = {};
      for (const { role, item } of (await pg.query(sql)).rows)
        (list[role] ||= []).push(item);
      for (const items of Object.values(list)) items.sort();
      return (role) => list[role] || [];
    };
    // Reads the real access lists, so TRUNCATE and column grants count too.
    const tables = await granted(`
      select coalesce(r.rolname, 'public') as role, x.name || ' ' || lower(x.privilege_type) as item from (
        select c.relname as name, a.* from pg_class c, aclexplode(c.relacl) a
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
        union all
        select c.relname || '.' || t.attname, a.* from pg_class c
        join pg_attribute t on t.attrelid = c.oid, aclexplode(t.attacl) a
        where c.relnamespace = 'public'::regnamespace
      ) x left join pg_roles r on r.oid = x.grantee`);
    for (const [role, expected] of Object.entries(TABLES))
      assert.deepEqual(tables(role), expected, `tables for ${role}`);
    assert.deepEqual(
      tables("service_role").filter((item) => item.startsWith("store_")),
      [],
      "Edge Functions reach the shop only through its functions",
    );
    const functions = await granted(`
      select coalesce(r.rolname, 'public') as role, p.proname as item
      from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      left join pg_roles r on r.oid = a.grantee where p.pronamespace = 'public'::regnamespace`);
    for (const [role, expected] of Object.entries(FUNCTIONS))
      assert.deepEqual(functions(role), expected, `functions for ${role}`);
    const { rows } = await pg.query(
      "select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity",
    );
    assert.deepEqual(rows, [], "every table has row level security");
  });

for (const grants of ["strict", "legacy"])
  test(`with ${grants} defaults the owner can work and nobody else can`, async (t) => {
    const pg = await database(grants);
    t.after(() => pg.close());
    const as = (role, sql, user = "") =>
      pg.transaction(async (tx) => {
        await tx.exec(
          `set local request.jwt.claim.sub='${user}'; set local role ${role}`,
        );
        return tx.query(sql);
      });
    const asOwner = (sql) => as("authenticated", sql, owner);
    const asOutsider = (sql) => as("authenticated", sql, outsider);
    const save = "update site_drafts set updated_at=now(), config=config";
    const add = (image) =>
      `insert into store_products(kind,title,price_cents,image_url) values('poster','Test',20000,'${image}')`;

    // The two things that failed on a new project before migration 021.
    assert.equal((await asOwner(save)).affectedRows, 1);
    await asOwner(add("https://example.com/a.webp"));
    await asOwner("select publish_site()");
    // The checks behind them still run.
    await assert.rejects(asOwner(add("javascript:alert(1)")), {
      code: "23514",
    });
    await assert.rejects(asOwner("update site_drafts set config='{}'"), {
      code: "23514",
    });

    // Signed in, but not the owner.
    assert.equal((await asOutsider(save)).affectedRows, 0);
    await assert.rejects(asOutsider(add("https://example.com/a.webp")), denied);
    for (const table of [
      "site_drafts",
      "site_followers",
      "store_products",
      "store_settings",
      "store_orders",
      "store_donations",
    ])
      assert.deepEqual(
        (await asOutsider(`select * from ${table}`)).rows,
        [],
        table,
      );
    await assert.rejects(asOutsider("select publish_site()"), denied);

    // Visitors, with the public key only.
    const { rows } = await pg.query(
      "select relname as name from pg_class where relnamespace='public'::regnamespace and relkind='r'",
    );
    assert.ok(rows.length >= 14);
    for (const { name } of rows)
      for (const sql of [
        `select * from ${name}`,
        `delete from ${name}`,
        `truncate ${name} cascade`,
      ])
        await assert.rejects(as("anon", sql), denied, sql);
    for (const call of [
      "valid_destination('https://example.com', true)",
      "validate_config('{}')",
      "get_gated_links()",
      "store_mode()",
    ])
      await assert.rejects(as("anon", `select public.${call}`), denied, call);

    // What the Edge Functions' own role needs, and the buyer details it must not read.
    for (const sql of [
      "insert into analytics_events(id,event_type,source,device,visitor) values(gen_random_uuid(),'page_view','direct','mobile',gen_random_uuid())",
      "insert into site_followers(id,accounts,synced_at) values(1,'[]',now()) on conflict(id) do update set accounts=excluded.accounts",
      "select connected_at from youtube_connection",
      "delete from youtube_oauth_states where expires_at<now()",
      "update youtube_live_cache set lease_until=null where id=1",
      "select claim_youtube_live_check()",
    ])
      await as("service_role", sql);
    for (const table of ["store_orders", "store_settings", "store_products"])
      await assert.rejects(
        as("service_role", `select * from ${table}`),
        denied,
        table,
      );
  });
