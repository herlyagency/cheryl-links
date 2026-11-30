import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sample } from "../src/model.js";
const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  outsider = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
test("Postgres migrations enforce private drafts, atomic publishing, schedules and owner analytics", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(id uuid,bucket_id text); alter table storage.objects enable row level security;
 grant usage on schema public,auth,storage to anon,authenticated,service_role;
 insert into auth.users values('${owner}'),('${outsider}');`);
    for (const file of [
      "001_site.sql",
      "002_analytics.sql",
      "004_seed.sql",
      "005_function_permissions.sql",
      "006_followers.sql",
      "007_manual_followers.sql",
      "008_social_platforms.sql",
      "009_automatic_payment_icons.sql",
      "010_celebration_animations.sql",
      "011_link_highlights.sql",
      "012_highlight_intensity.sql",
      "013_youtube_live.sql",
      "014_link_discounts.sql",
      "016_conversion_layout.sql",
    ])
      await pg.exec(
        await readFile(
          new URL("../supabase/migrations/" + file, import.meta.url),
          "utf8",
        ),
      );
    const discount = structuredClone(sample);
    Object.assign(discount.links[0], {
      discountEnabled: true,
      discountText: "10% OFF",
      discountColor: "lime",
      discountFont: "rounded",
    });
    const valid = async () =>
      (
        await pg.query("select public.validate_config($1::jsonb) as valid", [
          JSON.stringify(discount),
        ])
      ).rows[0].valid;
    assert.equal(await valid(), true);
    discount.links[0].discountText = "x".repeat(31);
    assert.equal(await valid(), false);
    discount.links[0].discountText = "FREE";
    discount.links[0].discountColor = "invalid";
    assert.equal(await valid(), false);
    discount.links[0].discountColor = "coral";
    discount.links[0].discountEnabled = "true";
    assert.equal(await valid(), false);
    discount.links[0].discountEnabled = true;
    Object.assign(discount.theme, {
      followerSize: "large",
      followerFont: "mono",
      followerFormat: "compact",
      primaryCta: false,
    });
    assert.equal(await valid(), true);
    for (const [key, bad] of [
      ["followerSize", "huge"],
      ["followerFont", "comic"],
      ["followerFormat", "words"],
      ["primaryCta", "yes"],
    ]) {
      const before = discount.theme[key];
      discount.theme[key] = bad;
      assert.equal(await valid(), false, key);
      discount.theme[key] = before;
    }
    const liveId = "cc11aa22-bb33-4dd4-8ee5-ff6677889900";
    const originalPublished = (
      await pg.query("select config from public.site_published where id=1")
    ).rows[0]?.config;
    const manual = structuredClone(sample);
    manual.profile.liveMode = "manual";
    manual.profile.liveUrl = "https://www.youtube.com/@Cherylxxw/live";
    await pg.query(
      "insert into public.site_published(id,config) values(1,$1::jsonb) on conflict(id) do update set config=excluded.config",
      [JSON.stringify(manual)],
    );
    assert.ok(
      (
        await pg.query("select public.get_public_site() as site")
      ).rows[0].site.links.some((link) => link.id === liveId),
    );
    manual.profile.liveMode = "auto";
    await pg.query(
      "update public.site_published set config=$1::jsonb where id=1",
      [JSON.stringify(manual)],
    );
    await pg.query(
      "update public.youtube_live_cache set result=$1::jsonb,checked_at=now() where id=1",
      [
        JSON.stringify({
          status: "live",
          url: "https://www.youtube.com/watch?v=abcdefghijk",
          title: "Live test",
        }),
      ],
    );
    assert.ok(
      (
        await pg.query("select public.get_public_site() as site")
      ).rows[0].site.links.some((link) => link.id === liveId),
    );
    await pg.exec(
      "update public.youtube_live_cache set checked_at=now()-interval '7 minutes' where id=1",
    );
    assert.ok(
      !(
        await pg.query("select public.get_public_site() as site")
      ).rows[0].site.links.some((link) => link.id === liveId),
    );
    if (originalPublished)
      await pg.query(
        "update public.site_published set config=$1::jsonb where id=1",
        [JSON.stringify(originalPublished)],
      );
    else await pg.exec("delete from public.site_published where id=1");
    await pg.exec(
      "update public.youtube_live_cache set result=null,checked_at=null,lease_until=null where id=1; set role anon",
    );
    await assert.rejects(pg.query("select * from public.youtube_connection"));
    await assert.rejects(pg.query("select public.claim_youtube_live_check()"));
    await pg.exec("reset role; set role service_role");
    assert.equal(
      (await pg.query("select public.claim_youtube_live_check() as claimed"))
        .rows[0].claimed,
      true,
    );
    assert.equal(
      (await pg.query("select public.claim_youtube_live_check() as claimed"))
        .rows[0].claimed,
      false,
    );
    await pg.exec("reset role");
    for (const mode of ["auto", "off", "manual", "unknown"]) {
      const config = structuredClone(sample);
      config.profile.liveMode = mode;
      config.profile.liveUrl = "https://www.youtube.com/@Cherylxxw/live";
      const result = await pg.query(
        "select public.validate_config($1::jsonb) as valid",
        [JSON.stringify(config)],
      );
      assert.equal(result.rows[0].valid, mode !== "unknown");
    }
    for (const highlight of [
      "none",
      "float",
      "bounce",
      "wiggle",
      "pulse",
      "tilt",
      "shine",
      "glow",
      "invalid",
    ]) {
      const config = structuredClone(sample);
      config.links[0].highlight = highlight;
      const result = await pg.query(
        "select public.validate_config($1::jsonb) as valid",
        [JSON.stringify(config)],
      );
      assert.equal(result.rows[0].valid, highlight !== "invalid");
    }
    for (const intensity of [1, 5, 0, 6, 2.5, "3", null]) {
      const config = structuredClone(sample);
      config.links[0].highlightIntensity = intensity;
      const result = await pg.query(
        "select public.validate_config($1::jsonb) as valid",
        [JSON.stringify(config)],
      );
      assert.equal(result.rows[0].valid, intensity === 1 || intensity === 5);
    }
    for (const effect of [
      "none",
      "confetti",
      "birthday",
      "snow",
      "hearts",
      "halloween",
      "sparkles",
      "invalid",
    ]) {
      const config = structuredClone(sample);
      config.theme.celebration = effect;
      config.theme.celebrationDuration = 10;
      const result = await pg.query(
        "select public.validate_config($1::jsonb) as valid",
        [JSON.stringify(config)],
      );
      assert.equal(result.rows[0].valid, effect !== "invalid");
    }
    for (const duration of [null, "10", 0, 100]) {
      const config = structuredClone(sample);
      config.theme.celebrationDuration = duration;
      const result = await pg.query(
        "select public.validate_config($1::jsonb) as valid",
        [JSON.stringify(config)],
      );
      assert.equal(result.rows[0].valid, false);
    }
    await pg.exec(`insert into public.site_owner(user_id) values('${owner}');`);
    await pg.exec("set role service_role");
    await pg.query(
      "insert into public.site_followers(id,accounts) values(1,$1)",
      [
        JSON.stringify([
          { platform: "youtube", account: "youtube:test", count: 1200 },
          { platform: "instagram", account: "instagram:test", count: 3400 },
          { platform: "tiktok", account: "tiktok:test", count: null },
        ]),
      ],
    );
    await pg.exec("reset role; set role anon");
    assert.equal(
      (await pg.query("select public.get_follower_total() as report")).rows[0]
        .report.total,
      4600,
    );
    await assert.rejects(
      pg.query("select * from public.site_followers"),
      /permission denied/,
    );
    await pg.exec("reset role");
    await pg.exec("set role anon");
    assert.equal(
      (await pg.query("select public.get_public_site() as site")).rows[0].site,
      null,
    );
    await assert.rejects(
      pg.query("select * from public.site_drafts"),
      /permission denied/,
    );
    await assert.rejects(
      pg.query("select * from public.site_published"),
      /permission denied/,
    );
    await assert.rejects(
      pg.query("select * from public.analytics_events"),
      /permission denied/,
    );
    await assert.rejects(
      pg.query("select public.take_budget('fake',now(),100)"),
      /permission denied/,
    );
    await pg.exec(
      `reset role; set request.jwt.claim.sub='${outsider}'; set role authenticated;`,
    );
    assert.equal(
      (await pg.query("select * from public.site_followers")).rows.length,
      0,
    );
    await assert.rejects(
      pg.query("update public.site_followers set accounts='[]'"),
      /permission denied/,
    );
    assert.equal(
      (await pg.query("select * from public.site_drafts")).rows.length,
      0,
    );
    await assert.rejects(
      pg.query("select public.publish_site()"),
      /Owner access required/,
    );
    await assert.rejects(
      pg.query("select public.analytics_report(now()-interval '1 day',now())"),
      /Owner access required/,
    );
    await pg.exec(
      `reset role; set request.jwt.claim.sub='${owner}'; set role authenticated;`,
    );
    assert.equal(
      (await pg.query("select public.is_owner() as yes")).rows[0].yes,
      true,
    );
    await pg.query("select public.publish_site()");
    const config = structuredClone(sample);
    config.socials[2].icon = "auto";
    config.socials[3].icon = "cashapp";
    config.socials[0].icon = "twitter";
    config.socials[1].icon = "kick";
    config.socials[0].followers = 1200;
    config.socials[1].followers = 3400;
    config.links[0].active = false;
    config.links[1].start = "2099-01-01T00:00:00Z";
    config.links[2].end = "2000-01-01T00:00:00Z";
    await pg.query("update public.site_drafts set config=$1 where id=1", [
      JSON.stringify(config),
    ]);
    // Saving does not publish.
    assert.equal(
      (await pg.query("select public.get_public_site() as site")).rows[0].site
        .links.length,
      5,
    );
    await pg.query("select public.publish_site()");
    await pg.exec("reset role; set role anon");
    assert.equal(
      (await pg.query("select public.get_public_site() as site")).rows[0].site
        .links.length,
      2,
    );
    await pg.exec(
      `reset role; set request.jwt.claim.sub='${owner}'; set role authenticated;`,
    );
    assert.equal(
      (await pg.query("select public.get_public_site() as site")).rows[0].site
        .socials[0].followers,
      1200,
    );
    for (const followers of [-1, 1.5, "123", 1000000000001]) {
      const invalid = structuredClone(config);
      invalid.socials[0].followers = followers;
      await assert.rejects(
        pg.query("update public.site_drafts set config=$1 where id=1", [
          JSON.stringify(invalid),
        ]),
        /check constraint/,
      );
    }
    config.links[0].url = "javascript:alert(1)";
    await assert.rejects(
      pg.query("update public.site_drafts set config=$1 where id=1", [
        JSON.stringify(config),
      ]),
      /check constraint/,
    );
    config.links[0].url = "https://example.com";
    config.links[0].background = "red; background:url(https://bad.com)";
    await assert.rejects(
      pg.query("update public.site_drafts set config=$1 where id=1", [
        JSON.stringify(config),
      ]),
      /check constraint/,
    );
    await pg.exec("reset role");
    assert.equal(
      (
        await pg.query(
          "select public.take_budget('test',date_trunc('minute',now()),1) as ok",
        )
      ).rows[0].ok,
      true,
    );
    assert.equal(
      (
        await pg.query(
          "select public.take_budget('test',date_trunc('minute',now()),1) as ok",
        )
      ).rows[0].ok,
      false,
    );
  } finally {
    await pg.close();
  }
});
