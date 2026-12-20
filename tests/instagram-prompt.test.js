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

function visit(userAgent, href = url, clipboard) {
  const prompt = { hidden: true };
  const button = {};
  const status = {};
  const field = { hidden: true, focus() {}, select() {} };
  const elements = {
    "instagram-prompt": prompt,
    "copy-link": button,
    "copy-help": status,
    "manual-link": field,
  };
  runInNewContext(script, {
    navigator: { userAgent, clipboard },
    location: new URL(href),
    document: {
      referrer: "https://l.instagram.com/",
      getElementById: (id) => elements[id],
    },
  });
  return { prompt, button, status, field };
}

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
