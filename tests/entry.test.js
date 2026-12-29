import test from "node:test";
import assert from "node:assert/strict";
import { handle } from "../worker/entry.js";
import { verifyEntry } from "../supabase/functions/entry-check/verify.js";

const env = { ENTRY_WORKER_KEY: "a".repeat(64), ENTRY_PASS_KEY: "test-pass" };
const base = "https://cherylxxw.com";
const post = (origin = base) =>
  new Request(base + "/_entry", {
    method: "POST",
    headers: { origin, "content-length": "5" },
    body: "token",
  });
const ok = { action: "site_entry", hostname: "cherylxxw.com", success: true };
const backend = (result) => async (url, init) =>
  verifyEntry(
    new Request(url, init),
    "secret",
    "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
    async (url, init) => {
      assert.equal(
        url,
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      );
      assert.equal(init.body.get("response"), "token");
      return Response.json(result);
    },
  );

test("Every visitor needs verification for pages, order returns and the snapshot", async () => {
  for (const path of [
    "/",
    "/index.html",
    "/admin/",
    "/?order=abc",
    "/site.json",
    "/404.html",
  ]) {
    const response = await handle(new Request(base + path), env, () =>
      assert.fail("origin hit"),
    );
    assert.equal(response.status, 403);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const page = await response.text();
    assert.match(page, /turnstile.render/);
    assert.doesNotMatch(page, /site-data|order=abc|test-pass|test-service/);
  }
});
test("Only a successful entry token for this host creates an HTTP-only browser pass", async () => {
  for (const result of [
    { ...ok, success: false },
    { ...ok, hostname: "other.example" },
    { ...ok, action: "checkout" },
    {},
  ]) {
    const rejected = await handle(post(), env, backend(result));
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.has("set-cookie"), false);
  }
  assert.equal(
    (await handle(post("https://other.example"), env, backend(ok))).status,
    403,
  );
  assert.equal(
    (
      await handle(post(), env, () => {
        throw Error("offline");
      })
    ).status,
    503,
  );
  assert.equal(
    (await verifyEntry(post(), "a", "b", () => assert.fail())).status,
    403,
  );
  const r = await handle(post(), env, backend(ok));
  assert.equal(r.status, 204);
  const cookie = r.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const headers = { Cookie: cookie.split(";")[0] };
  const confirm = new Request(base + "/_entry/confirm", { headers });
  assert.equal((await handle(confirm, env)).status, 204);
  const res = await handle(
    new Request(base + "/?order=abc", { headers }),
    env,
    (req) => {
      assert.equal(req.url, base + "/?order=abc");
      assert.equal(req.headers.has("cookie"), false);
      return new Response("site");
    },
  );
  assert.equal(await res.text(), "site");
  assert.equal(
    (await handle(confirm, { ...env, ENTRY_PASS_KEY: "rotated" })).status,
    403,
  );
  assert.equal(
    (
      await handle(
        new Request(confirm.url, { headers: { Cookie: headers.Cookie + "a" } }),
        env,
      )
    ).status,
    403,
  );
});
test("Pass expires, even if a browser still sends it", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const r = await handle(post(), env, backend(ok));
  now += 601000;
  const req = new Request(base + "/site.json", {
    headers: { Cookie: r.headers.get("set-cookie").split(";")[0] },
  });
  assert.equal((await handle(req, env)).status, 403);
});
test("Keep www redirects on the canonical host and preserve the query", async () => {
  const r = await handle(
    new Request("https://www.cherylxxw.com/?order=x"),
    env,
  );
  assert.equal(r.headers.get("location"), base + "/?order=x");
  assert.equal((await handle(new Request(base + "/"), {})).status, 503);
});
