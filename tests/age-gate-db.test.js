import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { sample } from "../src/model.js";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const outsider = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADULT_URL = "https://onlyfans.com/example";

async function database() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(id uuid,bucket_id text); alter table storage.objects enable row level security;
 grant usage on schema public,auth,storage to anon,authenticated,service_role;
 insert into auth.users values('${owner}'),('${outsider}');`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(dir)).sort())
    if (file !== "003_retention.sql")
      await pg.exec(await readFile(new URL(file, dir), "utf8"));
  await pg.exec(`insert into public.site_owner(user_id) values('${owner}')`);
  return pg;
}

function gatedSite(profile = {}) {
  const site = structuredClone(sample);
  Object.assign(site.profile, profile);
  Object.assign(site.links[1], {
    url: ADULT_URL,
    adult: true,
    title: "OnlyFans",
  });
  return site;
}
const valid = async (pg, site) =>
  (
    await pg.query("select public.validate_config($1::jsonb) as valid", [
      JSON.stringify(site),
    ])
  ).rows[0].valid;
async function publish(pg, site) {
  await pg.query(
    "insert into public.site_published(id,config) values(1,$1::jsonb) on conflict(id) do update set config=excluded.config",
    [JSON.stringify(site)],
  );
}
const publicSite = async (pg) =>
  (await pg.query("select public.get_public_site() as site")).rows[0].site;

test("validate_config accepts the age-gate settings and rejects wrong types", async () => {
  const pg = await database();
  try {
    assert.equal(await valid(pg, sample), true, "older configs stay valid");
    const site = gatedSite({ ageGate: true, openExternal: false });
    assert.equal(await valid(pg, site), true);
    for (const [where, key, bad] of [
      ["profile", "ageGate", "yes"],
      ["profile", "openExternal", 1],
    ]) {
      const copy = structuredClone(site);
      copy[where][key] = bad;
      assert.equal(await valid(pg, copy), false, key);
    }
    const copy = structuredClone(site);
    copy.links[1].adult = "true";
    assert.equal(await valid(pg, copy), false, "adult");
  } finally {
    await pg.close();
  }
});

test("get_public_site hides 18+ addresses only while the gate is on", async () => {
  const pg = await database();
  try {
    for (const profile of [{}, { ageGate: true }]) {
      await publish(pg, gatedSite(profile));
      const site = await publicSite(pg);
      const link = site.links.find((l) => l.id === sample.links[1].id);
      assert.equal(link.url, undefined, "gate on by default");
      assert.equal(link.gated, true);
      assert.equal(link.title, "OnlyFans");
      assert.ok(!JSON.stringify(site).includes(ADULT_URL));
      assert.equal(
        site.links.find((l) => l.id === sample.links[0].id).url,
        sample.links[0].url,
        "other links keep their address",
      );
    }
    await publish(pg, gatedSite({ ageGate: false }));
    const link = (await publicSite(pg)).links.find(
      (l) => l.id === sample.links[1].id,
    );
    assert.equal(link.url, ADULT_URL);
    assert.equal(link.gated, undefined);
  } finally {
    await pg.close();
  }
});

test("get_gated_links is server-only and returns visible 18+ links", async () => {
  const pg = await database();
  try {
    const site = gatedSite();
    site.links[2] = { ...site.links[2], adult: true, active: false };
    await publish(pg, site);
    for (const role of ["anon", "authenticated"]) {
      await pg.exec(`reset role; set role ${role}`);
      await assert.rejects(pg.query("select public.get_gated_links()"), role);
    }
    await pg.exec("reset role; set role service_role");
    const rows = (await pg.query("select public.get_gated_links() as links"))
      .rows[0].links;
    assert.deepEqual(rows, [{ id: sample.links[1].id, url: ADULT_URL }]);
  } finally {
    await pg.close();
  }
});

test("age_gate_summary counts people through the gate, owner only", async () => {
  const pg = await database();
  try {
    const link = sample.links[1].id;
    const v = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const at = "2026-12-01T12:00:00Z";
    const rows = [];
    // 10 people see the gate: 7 confirm (6 then open the link), 2 go back, 1 just leaves.
    for (let i = 1; i <= 10; i++) rows.push(["age_gate_view", i]);
    for (let i = 1; i <= 7; i++) rows.push(["age_gate_confirm", i]);
    for (let i = 1; i <= 6; i++) rows.push(["link_click", i]);
    rows.push(["age_gate_back", 8], ["age_gate_back", 9]);
    // Person 1 went back first, then confirmed: counted as confirmed only.
    rows.push(["age_gate_back", 1]);
    // A returning fan who skips the sheet still counts as opened.
    rows.push(["link_click", 11]);
    for (const [type, n] of rows)
      await pg.query(
        `insert into public.analytics_events(id,event_type,link_id,timestamp,source,device,visitor,identity)
         values(gen_random_uuid(),$1,$2,$3,'instagram','mobile',$4,'daily')`,
        [type, link, at, v(n)],
      );
    await assert.rejects(
      pg.query(
        `insert into public.analytics_events(id,event_type,link_id,timestamp,source,device,visitor,identity)
         values(gen_random_uuid(),'age_gate_view',null,$1,'instagram','mobile',$2,'daily')`,
        [at, v(1)],
      ),
      "gate events need a link",
    );
    const range = ["2026-11-30T00:00:00Z", "2026-12-02T00:00:00Z"];
    await pg.exec(
      `set request.jwt.claim.sub='${outsider}'; set role authenticated;`,
    );
    await assert.rejects(
      pg.query("select public.age_gate_summary($1,$2)", range),
    );
    await pg.exec(
      `reset role; set request.jwt.claim.sub='${owner}'; set role authenticated;`,
    );
    const summary = (
      await pg.query("select public.age_gate_summary($1,$2) as s", range)
    ).rows[0].s;
    assert.deepEqual(summary, {
      saw: 10,
      confirmed: 7,
      went_back: 2,
      opened: 7,
    });
  } finally {
    await pg.close();
  }
});
