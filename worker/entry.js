// Apply the same entry policy to every visitor. No user-agent or referrer checks.
const host = "cherylxxw.com";
const verifyURL =
  "https://xsvtainakcubyoqlrmcy.supabase.co/functions/v1/entry-check";
const lifetime = 600;
const name = "__Host-cheryl_entry";
const encoder = new TextEncoder();
const noStore = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

async function passKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function hasPass(request, secret) {
  const match = (request.headers.get("Cookie") || "").match(
    /(?:^|;\s*)__Host-cheryl_entry=(\d{13})\.([a-f0-9]{64})(?:;|$)/,
  );
  if (!match) return false;
  const [, expires, hex] = match;
  const ttl = Number(expires) - Date.now();
  if (ttl <= 0 || ttl > lifetime * 1000) return false;
  const bytes = Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
  return crypto.subtle.verify(
    "HMAC",
    await passKey(secret),
    bytes,
    encoder.encode(host + ":" + expires),
  );
}

async function check(request, env, send) {
  const fail = (status) => new Response(null, { status, headers: noStore });
  if (request.method !== "POST") return fail(405);
  if (request.headers.get("Origin") !== "https://" + host) return fail(403);
  const length = Number(request.headers.get("Content-Length"));
  if (!length || length > 2048) return fail(400);
  try {
    const response = await send(verifyURL, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: "Bearer " + env.ENTRY_WORKER_KEY,
        "Content-Type": "text/plain",
      },
      body: await request.text(),
      signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 204)
      return fail(response.status === 403 ? 403 : 503);
    const expires = Date.now() + lifetime * 1000;
    const signature = await crypto.subtle.sign(
      "HMAC",
      await passKey(env.ENTRY_PASS_KEY),
      encoder.encode(host + ":" + expires),
    );
    const hex = Array.from(new Uint8Array(signature), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    return new Response(null, {
      status: 204,
      headers: {
        ...noStore,
        "Set-Cookie":
          name +
          "=" +
          expires +
          "." +
          hex +
          "; Max-Age=" +
          lifetime +
          "; Path=/; HttpOnly; Secure; SameSite=Lax",
      },
    });
  } catch {
    return fail(503);
  }
}

function challenge() {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Checking your browser · Cheryl</title>
<style nonce="${nonce}">
body{margin:0;display:grid;place-items:center;min-height:100vh;min-height:100svh;text-align:center;background:#fff3f3;color:#482134;font:16px/1.5 system-ui,sans-serif}
main{width:min(94vw,360px)}h1{font:italic 54px Georgia,serif;margin:0}span{color:#b53565}
button{border:none;border-radius:30px;padding:13px 24px;background:#a92c58;color:white;font:inherit;cursor:pointer}
</style></head><body><main><h1>Cheryl<span>.</span></h1>
<p role="status" id="message">Checking your browser…</p>
<div id="widget"></div><noscript>Please enable JavaScript and reload this page.</noscript>
<button hidden id="retry">Try again</button></main>
<script nonce="${nonce}">
const message=document.getElementById('message'), retry=document.getElementById('retry');
retry.onclick=()=>location.reload();
function failed(){message.textContent='Couldn’t verify your browser. Allow cookies and try again.';retry.hidden=false;return true}
const timer=setTimeout(failed,60000);
async function verified(token){
  clearTimeout(timer);
  try {
    const res=await fetch('/_entry',{method:'POST',body:token,cache:'no-store'});
    if(res.status!==204)return failed();
    const confirm=await fetch('/_entry/confirm',{cache:'no-store'});
    if(confirm.status!==204)return failed();
    location.reload();
  } catch {failed()}
}
window.ready=()=>turnstile.render('#widget',{sitekey:'0x4AAAAAAFTN0KqagCQ2InEV',action:'site_entry',appearance:'interaction-only',callback:verified,'error-callback':failed,'expired-callback':failed,'timeout-callback':failed});
</script>
<script nonce="${nonce}" src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=ready&amp;render=explicit" async defer></script></body></html>`,
    {
      status: 403,
      headers: {
        ...noStore,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'nonce-${nonce}'; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; base-uri 'none'; frame-ancestors 'none'`,
      },
    },
  );
}

export async function handle(request, env, send = fetch) {
  const url = new URL(request.url);
  if (![host, "www." + host].includes(url.hostname))
    return new Response(null, { status: 404 });
  if (url.hostname !== host || url.protocol !== "https:") {
    url.hostname = host;
    url.protocol = "https:";
    url.port = "";
    return Response.redirect(url.toString(), 308);
  }
  const path = url.pathname;
  if (!env.ENTRY_PASS_KEY || !env.ENTRY_WORKER_KEY)
    return new Response("Verification unavailable", {
      status: 503,
      headers: noStore,
    });
  if (path === "/_entry") return check(request, env, send);
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405 });
  const passed = await hasPass(request, env.ENTRY_PASS_KEY);
  if (path === "/_entry/confirm")
    return new Response(null, { status: passed ? 204 : 403, headers: noStore });
  // Preserve discovery files and GitHub Pages certificate validation.
  const publicFile =
    ["/robots.txt", "/sitemap.xml", "/favicon.svg"].includes(path) ||
    /^\/\.well-known\/acme-challenge\/[A-Za-z0-9_-]+$/.test(path);
  if (!passed && !publicFile) return challenge();
  const upstream = new Request(request);
  upstream.headers.delete("Cookie");
  const response = await send(upstream);
  if (
    publicFile ||
    (response.ok &&
      /^\/(assets|media)\//.test(path) &&
      !response.headers.get("Content-Type")?.includes("text/html"))
  )
    return response;
  const page = new Response(response.body, response);
  page.headers.set("Cache-Control", noStore["Cache-Control"]);
  return page;
}

export default { fetch: (request, env) => handle(request, env) };
