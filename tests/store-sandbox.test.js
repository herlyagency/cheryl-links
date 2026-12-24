import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import { outsider, owner } from "./database-fixture.js";
import { ready, shop } from "./store-fixture.js";
import { STRIPE_VERSION } from "../supabase/functions/_shared/stripe.js";
import { EVENTS } from "../supabase/functions/stripe-webhook/handler.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const runbook = await read("docs/store-sandbox.md");
/** The SQL exactly as the runbook tells someone to run it. */
const sql = (name) =>
  runbook.match(
    new RegExp(`<!-- check:${name} -->\\s*\`\`\`sql\\n([\\s\\S]*?)\`\`\``),
  )[1];
const value = async (pg, name) =>
  Object.values((await pg.query(sql(name))).rows[0]);

test("the runbook's checks give the results it promises", async (t) => {
  const s = await shop({ settings: null });
  t.after(() => s.pg.close());
  assert.deepEqual(await value(s.pg, "database"), [
    "off",
    0,
    0,
    false,
    false,
    true,
  ]);
  // One owner, found by email, and never a second.
  await s.pg.exec(
    `delete from site_owner; alter table auth.users add email text;
     update auth.users set email='OWNER-EMAIL' where id='${owner}'`,
  );
  assert.deepEqual(await value(s.pg, "owner"), [owner]);
  await s.pg.exec(
    `update auth.users set email=null; update auth.users set email='OWNER-EMAIL' where id='${outsider}'`,
  );
  await assert.rejects(s.pg.query(sql("owner")), { code: "23505" });

  // With the runbook's placeholders the test shop opens and live stays blocked.
  await s.set({
    ...ready,
    mode: "test",
    tax_confirmed_mode: "test",
    ship_countries: ["US"],
    support_email: null,
    returns_policy: null,
  });
  assert.equal((await s.call("owner", "get_store")).mode, "test");
  assert.deepEqual(await value(s.pg, "live-blockers"), [
    ["tax_confirmed", "support_email", "returns_policy"],
  ]);
  assert.deepEqual(await value(s.pg, "health"), [0, 0]);
});

test("undo removes only the shop, can be redone, and refuses once there are live orders", async (t) => {
  const s = await shop();
  t.after(() => s.pg.close());
  await s.buy();
  await assert.rejects(s.pg.exec(sql("undo")), /Live orders exist/);
  await s.pg.exec("rollback");
  assert.equal((await s.orders()).length, 1);

  await s.pg.exec(
    "delete from store_orders; delete from store_events; reset role",
  );
  await s.pg.exec(sql("undo"));
  const left = async () =>
    (
      await s.pg.query(
        "select relname as name from pg_class where relnamespace='public'::regnamespace and relkind='r' and relname like 'store%' union all select proname from pg_proc where pronamespace='public'::regnamespace and proname like '%store%'",
      )
    ).rows.map((r) => r.name);
  assert.deepEqual(await left(), ["store_products"]);
  assert.equal(
    (await s.as("owner", "select title from store_products")).rows.length,
    1,
  );
  // The page itself still saves and publishes.
  await s.as("owner", "update site_drafts set config=config");
  await s.call("owner", "publish_site");
  await s.pg.exec(await read("supabase/migrations/020_store_orders.sql"));
  assert.ok((await left()).length > 10);
  assert.equal(await s.call("anon", "get_store"), null);
});

test("the runbook matches the code and keeps away from the live project", async () => {
  assert.ok(runbook.includes(`\`${STRIPE_VERSION}\``));
  const listed = runbook.match(/- Events: (.*)/)[1].match(/[a-z_.]+\.[a-z_]+/g);
  assert.deepEqual(listed.sort(), [...EVENTS].sort());
  for (const name of ["store-checkout", "stripe-webhook", "store-readiness"])
    await access(new URL(`supabase/functions/${name}/index.ts`, root));
  const count = (await readdir(new URL("supabase/migrations/", root))).length;
  assert.ok(runbook.includes(`Run all ${count} migrations`));
  // The live project appears only as the one to avoid, never as a target.
  for (const line of runbook.split("\n"))
    if (line.includes("xsvtainakcubyoqlrmcy"))
      assert.match(line, /must not appear|!= xsvtainakcubyoqlrmcy/);
  for (const line of runbook.split("\n"))
    if (/supabase functions/.test(line))
      assert.match(line, /--remote="\$SANDBOX_REF"/);
});
