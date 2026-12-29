// Server-to-server only. Never return a Turnstile secret or a reusable pass.
export async function verifyEntry(request, secret, keyDigest, send = fetch) {
  const reply = (status) =>
    new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!secret || !keyDigest) return reply(503);
  if (request.method !== "POST") return reply(405);
  const match = /^Bearer ([a-f0-9]{64})$/.exec(
    request.headers.get("Authorization") || "",
  );
  if (!match) return reply(403);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(match[1]),
  );
  const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (fingerprint !== keyDigest) return reply(403);
  try {
    const token = await request.text();
    if (!token || token.length > 2048) return reply(400);
    const res = await send(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: new URLSearchParams({ secret, response: token }),
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!res.ok) return reply(503);
    const result = await res.json();
    return reply(
      result.success === true &&
        result.hostname === "cherylxxw.com" &&
        result.action === "site_entry"
        ? 204
        : 403,
    );
  } catch {
    return reply(503);
  }
}
