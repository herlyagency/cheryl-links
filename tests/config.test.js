import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createServer } from "vite";
import { projectKey } from "../supabase/functions/_shared/keys.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const run = promisify(execFile);
// A stand-in backend. ".invalid" never resolves, so nothing here can reach a real project.
const URL_ = "https://backend.invalid";
const KEY = "sb_publishable_fixture";

/** Loads the app's own modules as a build with these variables would see them. */
async function load(t, env) {
  const server = await createServer({
    configFile: false,
    envFile: false,
    define: Object.fromEntries(
      Object.entries(env).map(([k, v]) => [
        `import.meta.env.${k}`,
        JSON.stringify(v),
      ]),
    ),
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: "custom",
  });
  t.after(() => server.close());
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls.push({
      url: String(input?.url || input),
      headers: new Headers(options?.headers || input?.headers),
    });
    return Response.json({ configured: true, callback: "from the backend" });
  });
  return {
    calls,
    api: await server.ssrLoadModule("/src/api.js"),
    pub: await server.ssrLoadModule("/src/public-api.js"),
  };
}

test("a configured site talks only to the backend it was built with", async (t) => {
  const { calls, api, pub } = await load(t, {
    VITE_SUPABASE_URL: URL_,
    VITE_SUPABASE_PUBLISHABLE_KEY: KEY,
  });
  assert.equal(pub.configured, true);
  assert.equal(pub.endpoint, `${URL_}/functions/v1/collect`);
  // The address shown for Google comes from the backend, exactly as before.
  assert.equal((await api.youtubeConnection()).callback, "from the backend");
  await pub.followerTotal();
  await pub.youtubeLiveStatus();
  await pub.unlockGatedLinks("token");
  await pub.publicStore.load();
  await pub.publicStore.buy({ product: "x" });
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      "functions/v1/youtube-connect",
      "rest/v1/rpc/get_follower_total",
      "functions/v1/live-status",
      "functions/v1/adult-links",
      "rest/v1/rpc/get_store",
      "functions/v1/store-checkout",
    ].map((path) => `${URL_}/${path}`),
  );
});

for (const [name, env] of [
  ["no configuration", {}],
  ["only the address", { VITE_SUPABASE_URL: URL_ }],
  ["only the key", { VITE_SUPABASE_PUBLISHABLE_KEY: KEY }],
])
  test(`with ${name}, the site contacts nothing and names no project`, async (t) => {
    const { calls, api, pub } = await load(t, env);
    assert.equal(pub.configured, false);
    assert.equal(api.db, null);
    assert.equal(pub.endpoint, "");
    assert.deepEqual(await api.youtubeConnection(), {
      configured: false,
      connected: false,
      callback: null,
    });
    assert.equal(await pub.publicStore.load(), null);
    assert.equal(await pub.followerTotal(), null);
    await assert.rejects(pub.unlockGatedLinks("token"));
    await assert.rejects(api.forceDeploy());
    assert.deepEqual(calls, []);
  });

test("no project address is written into the site's code", async () => {
  const files = (await readdir(new URL("src/", root))).filter((f) =>
    /\.jsx?$/.test(f),
  );
  assert.ok(files.length > 10);
  for (const file of files)
    assert.doesNotMatch(
      await read(`src/${file}`),
      /[a-z0-9]{20}\.supabase\.co|xsvtainakcubyoqlrmcy/,
      file,
    );
});

test("a deployment stops when its configuration is missing", async () => {
  const workflow = await read(".github/workflows/deploy.yml");
  // Runs the workflow's own check, not a copy of it.
  const guard = workflow
    .match(
      /name: Require production configuration[\s\S]*?run: \|\n([\s\S]*?)\n {6}- /,
    )[1]
    .replace(/^ {10}/gm, "");
  const check = (env) =>
    run("bash", ["-c", guard], { env: { PATH: process.env.PATH, ...env } });
  await check({ SITE_URL: URL_, SITE_KEY: KEY });
  await assert.rejects(check({}), { code: 1 });
  await assert.rejects(check({ SITE_URL: URL_ }), { code: 1 });
  await assert.rejects(check({ SITE_KEY: KEY }), { code: 1 });
  // The export script refuses on its own as well, before any request.
  for (const env of [{}, { VITE_SUPABASE_URL: URL_ }])
    await assert.rejects(
      run(process.execPath, ["scripts/static-site.mjs"], {
        cwd: fileURLToPath(root),
        env: { PATH: process.env.PATH, ...env },
      }),
      /Missing public Supabase configuration/,
    );
  // Every variable the site reads is passed to the build and documented.
  const readme = await read("README.md");
  const used = new Set();
  for (const file of await readdir(new URL("src/", root)))
    for (const [, name] of (await read(`src/${file}`)).matchAll(
      /import\.meta\.env\.(VITE_[A-Z_]+)/g,
    ))
      used.add(name);
  assert.ok(used.size >= 5);
  for (const name of used) {
    assert.ok(workflow.includes(`${name}: \${{ vars.${name} }}`), name);
    assert.match(readme, new RegExp(`\\| \`${name}\` +\\|`), name);
  }
});

test("Edge Functions prefer current project keys, accept legacy ones and never go without", () => {
  const from = (env, kind) => projectKey((name) => env[name], kind);
  const both = {
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_new"}',
    SUPABASE_SERVICE_ROLE_KEY: "legacy-service",
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_new"}',
    SUPABASE_ANON_KEY: "legacy-anon",
  };
  assert.equal(from(both, "secret"), "sb_secret_new");
  assert.equal(from(both, "publishable"), "sb_publishable_new");
  for (const value of [
    undefined,
    "",
    "{}",
    "null",
    "not json",
    '{"other":"x"}',
  ])
    assert.equal(
      from({ ...both, SUPABASE_SECRET_KEYS: value }, "secret"),
      "legacy-service",
    );
  assert.throws(
    () => from({ SUPABASE_SECRET_KEYS: '{"other":"sb_secret_x"}' }, "secret"),
    (error) => !/sb_secret/.test(error.message),
  );
});
