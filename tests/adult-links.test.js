import test from "node:test";
import assert from "node:assert/strict";
import { transformWithEsbuild } from "vite";
import { readFile } from "node:fs/promises";

const turnstile = new URL(
  "../supabase/functions/_shared/turnstile.js",
  import.meta.url,
).href;
const source = (
  await readFile(
    new URL("../supabase/functions/adult-links/handler.ts", import.meta.url),
    "utf8",
  )
).replace(/(['"])\.\.\/_shared\/turnstile\.js\1/, JSON.stringify(turnstile));
const { code } = await transformWithEsbuild(source, "handler.ts", {
  loader: "ts",
  target: "esnext",
});
const { createUnlocker } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);

const origin = "https://cherylxxw.com";
const links = [
  { id: "26666666-6666-4666-8666-666666666666", url: "https://onlyfans.com/x" },
];
function fixture({ budget = true } = {}) {
  const calls = [];
  const handle = createUnlocker({
    supabase: {
      rpc: async (name) => {
        calls.push(name);
        if (name === "take_budget") return { data: budget, error: null };
        if (name === "get_gated_links") return { data: links, error: null };
        return { data: null, error: { message: "unknown" } };
      },
    },
    turnstileSecret: "test-secret",
    origins: [origin],
  });
  return { handle, calls };
}
function req(body, headers = {}) {
  const text = JSON.stringify(body);
  return new Request(origin + "/functions/v1/adult-links", {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "content-length": String(text.length),
      ...headers,
    },
    body: text,
  });
}
const siteverify = (t, result) =>
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );

test("adult-links refuses other sites, bad bodies and missing tokens without revealing links", async () => {
  const f = fixture();
  assert.equal(
    (await f.handle(req({ token: "t" }, { origin: "https://evil.com" })))
      .status,
    403,
  );
  assert.equal((await f.handle(req({}))).status, 400);
  assert.equal((await f.handle(req({ token: "x".repeat(2049) }))).status, 400);
  assert.equal(
    (await f.handle(req({ token: "t", pad: "x".repeat(5000) }))).status,
    413,
  );
  assert.ok(!f.calls.includes("get_gated_links"));
});

test("adult-links returns 18+ addresses only after a valid Turnstile check for this site", async (t) => {
  let result = { success: false, hostname: "cherylxxw.com" };
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
  const f = fixture();
  assert.equal((await f.handle(req({ token: "t" }))).status, 403);
  result = { success: true, hostname: "evil.com" };
  assert.equal((await f.handle(req({ token: "t" }))).status, 403);
  assert.ok(!f.calls.includes("get_gated_links"));
  result = { success: true, hostname: "cherylxxw.com" };
  const ok = await f.handle(req({ token: "t" }));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { links });
  assert.equal(ok.headers.get("cache-control"), "no-store");
});

test("adult-links stops at the daily cap before calling Cloudflare", async (t) => {
  const verify = siteverify(t, { success: true, hostname: "cherylxxw.com" });
  const f = fixture({ budget: false });
  assert.equal((await f.handle(req({ token: "t" }))).status, 429);
  assert.equal(verify.mock.callCount(), 0);
});
