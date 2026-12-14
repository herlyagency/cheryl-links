import test from "node:test";
import assert from "node:assert/strict";
import {
  safeUrl,
  visible,
  attribution,
  deviceType,
  csv,
  validateSite,
  sample,
  rangeDates,
} from "../src/model.js";
import {
  signSession,
  verifySession,
  validEvent,
} from "../supabase/functions/collect/security.js";
test("URLs reject executable schemes, protocol-relative URLs and malformed images", () => {
  for (const u of [
    "javascript:alert(1)",
    "data:text/html,test",
    "//evil.com",
    'https://example.com/"x',
    "file:///tmp/foo",
  ])
    assert.equal(safeUrl(u), "");
  assert.ok(safeUrl("https://example.com/path?q=one"));
  assert.ok(safeUrl("mailto:hello@example.com"));
  assert.equal(safeUrl("http://example.com/x.jpg", true), "");
  assert.equal(safeUrl("/avatar.svg", true), "/avatar.svg");
});
test("schedules have inclusive start and exclusive expiry", () => {
  const l = {
    active: true,
    start: "2026-10-10T12:00:00Z",
    end: "2026-10-10T13:00:00Z",
  };
  assert.equal(visible(l, Date.parse(l.start) - 1), false);
  assert.equal(visible(l, Date.parse(l.start)), true);
  assert.equal(visible(l, Date.parse(l.end)), false);
  assert.equal(visible({ ...l, active: false }, Date.parse(l.start)), false);
});
test("attribution prioritizes explicit UTM and never invents a source", () => {
  assert.equal(attribution("", "").source, "Direct / unknown");
  assert.equal(
    attribution("https://instagram.com/private?secret=x", "").referrer,
    "instagram.com",
  );
  assert.equal(
    attribution("https://google.com/", "?utm_source=tiktok&utm_medium=bio")
      .source,
    "tiktok",
  );
});
test("attribution falls back to the in-app browser when the referrer is missing", () => {
  const ig =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/22B83 Instagram 356.0";
  assert.equal(attribution("", "", ig).source, "instagram");
  assert.equal(attribution("https://t.co/", "", ig).source, "t.co");
  assert.equal(attribution("", "?utm_source=qr", ig).source, "qr");
  assert.equal(
    attribution(
      "",
      "",
      "Mozilla/5.0 (Linux; Android 14) BytedanceWebview/d8a21c6",
    ).source,
    "tiktok",
  );
  assert.equal(
    attribution("", "", "Mozilla/5.0 Safari/605").source,
    "Direct / unknown",
  );
});
test("device type detects iPadOS posing as a Mac", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15";
  assert.equal(deviceType(mac, 0), "desktop");
  assert.equal(deviceType(mac, 5), "tablet");
  assert.equal(
    deviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Mobile/22B83"),
    "mobile",
  );
});
test("CSV escapes quotes, delimiters, and spreadsheet formulas", () => {
  assert.equal(
    csv([["=1+1", "a,b", 'say "hi"']]),
    '"\'=1+1","a,b","say ""hi"""',
  );
});
test("validation rejects unsafe links and reversed schedules", () => {
  assert.equal(
    validateSite(structuredClone(sample)).profile.display_name,
    "Cheryl",
  );
  const bad = structuredClone(sample);
  bad.links[0].url = "javascript:alert(1)";
  assert.throws(() => validateSite(bad));
  bad.links[0].url = "https://example.com";
  bad.links[0].start = "2030-01-02";
  bad.links[0].end = "2030-01-01";
  assert.throws(() => validateSite(bad));
});
test("signed sessions cannot be forged or used after expiry", async () => {
  const secret = "a".repeat(64),
    now = Date.now();
  const token = await signSession(
    { visitor: "test", expires: now + 60000 },
    secret,
  );
  assert.equal((await verifySession(token, secret, now)).visitor, "test");
  assert.equal(await verifySession(token + "x", secret, now), null);
  assert.equal(await verifySession(token, "b".repeat(64), now), null);
  assert.equal(await verifySession(token, secret, now + 61000), null);
});
test("events require valid IDs and valid type/link pairings", () => {
  const id = sample.links[0].id;
  assert.equal(
    validEvent({ event_id: id, event_type: "page_view", link_id: null }),
    true,
  );
  assert.equal(
    validEvent({ event_id: id, event_type: "link_click", link_id: id }),
    true,
  );
  assert.equal(
    validEvent({ event_id: id, event_type: "page_view", link_id: id }),
    false,
  );
  assert.equal(
    validEvent({ event_id: "bad", event_type: "link_click", link_id: id }),
    false,
  );
});
test("date ranges respect local midnight and yesterday excludes today", () => {
  const now = new Date(2026, 9, 10, 12);
  const r = rangeDates("Yesterday", "", "", now);
  assert.equal(new Date(r.from).getDate(), 9);
  assert.equal(new Date(r.to).getDate(), 10);
});

test("moods clear overriding link styles and preserve content and thumbnails", async () => {
  const { applyMood, presets } = await import("../src/model.js");
  const original = structuredClone(sample);
  original.links[0].thumbnail = "https://example.com/photo.jpg";
  const dark = applyMood(original, presets["Minimal Dark"]);
  assert.equal(dark.theme.background, "#171a19");
  assert.equal(dark.links[0].background, "");
  assert.equal(dark.links[0].text, "");
  assert.equal(dark.links[0].thumbnail, original.links[0].thumbnail);
  assert.equal(dark.links[0].url, original.links[0].url);
  assert.equal(original.links[0].background, "#e3ebde");
  assert.equal(
    applyMood(original, presets["Minimal Dark"], true).links[0].background,
    "#e3ebde",
  );
  validateSite(dark);
});

test("automatic thumbnails parse video formats, reject impostor hosts and honor overrides", async () => {
  const { automaticThumbnail, linkThumbnail } = await import("../src/model.js");
  const id = "xqpZBSFcitQ",
    expected = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  for (const url of [
    `https://www.youtube.com/watch?v=${id}&t=5`,
    `https://youtu.be/${id}?si=x`,
    `https://youtube.com/shorts/${id}`,
    `https://youtube.com/live/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`,
  ])
    assert.equal(automaticThumbnail(url), expected);
  for (const url of [
    "https://youtube.com/@cherylxxw",
    "https://instagram.com/cherylxxw",
    `https://youtube.com.evil.com/watch?v=${id}`,
    "https://youtube.com/watch?v=bad",
    "javascript:alert(1)",
  ])
    assert.equal(automaticThumbnail(url), "");
  assert.equal(
    linkThumbnail({
      url: `https://youtu.be/${id}`,
      thumbnail: "https://example.com/custom.jpg",
    }),
    "https://example.com/custom.jpg",
  );
  assert.equal(
    linkThumbnail({
      url: `https://youtu.be/${id}`,
      thumbnail: "javascript:alert(1)",
    }),
    expected,
  );
});

test("a YouTube URL pasted into the thumbnail field becomes an image", async () => {
  const { linkThumbnail } = await import("../src/model.js");
  assert.equal(
    linkThumbnail({
      url: "https://example.com/",
      thumbnail: "https://www.youtube.com/watch?v=xqpZBSFcitQ&t=5919s",
    }),
    "https://i.ytimg.com/vi/xqpZBSFcitQ/hqdefault.jpg",
  );
});

test("celebrations validate supported effects and finite durations while retaining older drafts", () => {
  assert.doesNotThrow(() => validateSite(structuredClone(sample)));
  for (const celebration of [
    "none",
    "confetti",
    "birthday",
    "snow",
    "hearts",
    "halloween",
    "sparkles",
  ]) {
    const site = structuredClone(sample);
    site.theme.celebration = celebration;
    site.theme.celebrationDuration = 20;
    assert.doesNotThrow(() => validateSite(site));
  }
  for (const settings of [
    { celebration: "unknown" },
    { celebrationDuration: 100 },
    { celebrationDuration: "10" },
  ]) {
    const site = structuredClone(sample);
    Object.assign(site.theme, settings);
    assert.throws(() => validateSite(site), /celebration/);
  }
});

test("per-link highlights validate without changing older links", () => {
  for (const highlight of [
    undefined,
    "none",
    "float",
    "bounce",
    "wiggle",
    "pulse",
    "tilt",
    "shine",
    "glow",
  ]) {
    const site = structuredClone(sample);
    site.links[0].highlight = highlight;
    assert.doesNotThrow(() => validateSite(site));
  }
  const site = structuredClone(sample);
  site.links[0].highlight = "unknown";
  assert.throws(() => validateSite(site), /highlight/);
});
test("18+ settings validate and external links leave only in-app browsers", async () => {
  const { validateSite, externalUrl, inAppBrowser } =
    await import("../src/model.js");
  const site = structuredClone(sample);
  Object.assign(site.profile, { ageGate: false, openExternal: true });
  site.links[0].adult = true;
  assert.equal(validateSite(site), site);
  site.links[0].adult = "yes";
  assert.throws(() => validateSite(site));
  site.links[0].adult = true;
  site.profile.openExternal = "on";
  assert.throws(() => validateSite(site));

  const url = "https://onlyfans.com/example?ref=bio";
  const instagramAndroid =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 Instagram 356.0.0.0 Android";
  const instagramIphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Instagram 356.0.0.0";
  const safari =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  assert.equal(inAppBrowser(instagramIphone), true);
  assert.equal(inAppBrowser(safari), false);
  assert.equal(
    externalUrl(url, instagramAndroid),
    "intent://onlyfans.com/example?ref=bio#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fonlyfans.com%2Fexample%3Fref%3Dbio;end",
  );
  assert.equal(
    externalUrl(url, instagramIphone),
    "x-safari-https://onlyfans.com/example?ref=bio",
  );
  assert.equal(externalUrl(url, safari), url, "already in a real browser");
  assert.equal(externalUrl("mailto:a@b.co", instagramIphone), "mailto:a@b.co");
});

test("youtube links give a playable video id", async () => {
  const { youtubeId } = await import("../src/model.js");
  const id = "dQw4w9WgXcQ";
  for (const url of [
    `https://youtu.be/${id}`,
    `https://www.youtube.com/watch?v=${id}&t=5`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtube.com/shorts/${id}`,
  ])
    assert.equal(youtubeId(url), id);
  for (const url of [
    "https://youtube.com/@cherylxxw",
    `https://youtube.com.evil.com/watch?v=${id}`,
    "https://instagram.com/p/abc",
    "",
  ])
    assert.equal(youtubeId(url), "");
});
