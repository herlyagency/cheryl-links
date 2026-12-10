/**
 * Server-side Cloudflare Turnstile check, shared by the collector and the age gate.
 * Returns "ok", "rejected" (bad, reused or foreign-site token) or "unavailable".
 */
export async function verifyTurnstile(token, secret, origins) {
  const verification = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(6000),
    },
  );
  if (!verification.ok) return "unavailable";
  const result = await verification.json();
  return result.success &&
    origins.some((o) => new URL(o).hostname === result.hostname)
    ? "ok"
    : "rejected";
}
