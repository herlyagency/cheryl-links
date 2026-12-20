import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// Exercise the actual inline script. It has to run before the static export's
// prerendered links are parsed, independently of the React bundle.
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const beforeRoot = html.split('<div id="root">')[0];
const script = beforeRoot.match(/<script>([\s\S]*?)<\/script>/)[1];
const android =
  "Mozilla/5.0 (Linux; Android 14; wv) Chrome/131 Mobile Safari/537.36";
const ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Mobile/22B83";
const url = "https://cherylxxw.com/?utm_source=instagram&ref=a%2Bb#links";

function visit(
  userAgent,
  href = url,
  clipboard,
  sessionStorage = new MapStorage(),
) {
  const prompt = { hidden: true };
  const link = { hidden: true };
  const menu = { hidden: false };
  const requests = [];
  const button = {};
  const status = {};
  const field = { hidden: true, focus() {}, select() {} };
  const elements = {
    "instagram-prompt": prompt,
    "open-browser": link,
    "browser-help": menu,
    "copy-link": button,
    "copy-help": status,
    "manual-link": field,
  };
  runInNewContext(script, {
    navigator: { userAgent, clipboard },
    sessionStorage,
    location: new URL(href),
    document: {
      createElement: (tag) => ({ tag }),
      head: { append: (element) => requests.push(element) },
      referrer: "https://l.instagram.com/",
      getElementById: (id) => elements[id],
    },
  });
  return { prompt, button, status, field, link, menu, requests };
}

class MapStorage extends Map {
  getItem(key) {
    return this.get(key);
  }
  setItem(key, value) {
    this.set(key, value);
  }
}

test("iOS requests confirmation once and keeps a tap target after cancellation", () => {
  const ua = ios + " Instagram 356.0";
  const storage = new MapStorage();
  const target = "instagram://extbrowser/?url=" + encodeURIComponent(url);
  const { requests, link, menu } = visit(ua, url, undefined, storage);
  assert.deepEqual(requests, [
    { tag: "meta", httpEquiv: "refresh", content: "0;url=" + target },
  ]);
  assert.equal(link.href, target);
  assert.equal(link.hidden, false);
  assert.equal(menu.hidden, true);
  link.onclick();
  assert.equal(menu.hidden, false);
  for (const session of [storage, null]) {
    const retry = visit(ua, url, undefined, session);
    assert.equal(retry.requests.length, 0);
    assert.equal(retry.link.href, target);
    assert.equal(retry.link.hidden, false);
  }
});

test("Android uses a tap with the full URL and no hard-coded browser", () => {
  const { link, menu, requests } = visit(android + " Instagram");
  assert.equal(requests.length, 0);
  assert.equal(link.hidden, false);
  assert.equal(
    link.href,
    "intent://cherylxxw.com/?utm_source=instagram&ref=a%2Bb#links#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end",
  );
  assert.equal(menu.hidden, true);
  link.onclick();
  assert.equal(menu.hidden, false);
});

test("unsupported handoffs keep the menu instructions visible", () => {
  for (const [agent, target] of [
    ["Instagram", url],
    [ios + " Instagram", "http://localhost/"],
    [android + " Instagram", url + "#Intent;package=other;end"],
  ]) {
    const { link, menu, requests } = visit(agent, target);
    assert.equal(link.hidden, true);
    assert.equal(menu.hidden, false);
    assert.equal(requests.length, 0);
  }
});

test("Instagram shows the prompt on public pages only", () => {
  for (const ua of [
    ios + " Instagram 356.0",
    android + " Instagram 356.0 Android",
  ]) {
    assert.equal(visit(ua).prompt.hidden, false);
    assert.equal(visit(ua, "https://cherylxxw.com/bio").prompt.hidden, false);
    for (const path of ["/admin", "/admin/"])
      assert.equal(
        visit(ua, "https://cherylxxw.com" + path).prompt.hidden,
        true,
      );
  }
});

test("a referral or campaign tag alone never repeats the prompt", () => {
  for (const ua of [
    ios + " Safari/604.1",
    android,
    android + " TikTok",
    "FBAN/FBIOS",
  ])
    assert.equal(visit(ua).prompt.hidden, true);
});

test("copy keeps the full URL and leaves the prompt visible", async () => {
  let copied;
  const { button, status, prompt } = visit(ios + " Instagram", url, {
    writeText: async (text) => {
      copied = text;
    },
  });
  await button.onclick();
  assert.equal(copied, url);
  assert.match(status.textContent, /copied/);
  assert.equal(prompt.hidden, false);
});

test("missing or denied clipboard access reveals a selectable URL", async () => {
  for (const clipboard of [
    undefined,
    {
      writeText: async () => {
        throw Error("Denied");
      },
    },
  ]) {
    const { button, field, prompt } = visit(
      android + " Instagram",
      url,
      clipboard,
    );
    await button.onclick();
    assert.equal(field.hidden, false);
    assert.equal(field.value, url);
    assert.equal(prompt.hidden, false);
  }
});
