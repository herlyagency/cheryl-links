// The small part of Stripe's API the shop needs, without a package to install or update.
export const STRIPE_VERSION = "2026-12-16.endive";

const encoder = new TextEncoder();

/**
 * Store secrets by mode. Sandbox and live are separate names, so switching the shop's mode
 * can never pair a live order with sandbox credentials or the other way round.
 */
export function storeSecrets(read) {
  return {
    test: {
      key: read("STRIPE_STORE_TEST_KEY") || "",
      webhook: read("STRIPE_STORE_TEST_WEBHOOK_SECRET") || "",
    },
    live: {
      key: read("STRIPE_STORE_LIVE_KEY") || "",
      webhook: read("STRIPE_STORE_LIVE_WEBHOOK_SECRET") || "",
    },
  };
}
/** Only restricted keys of the right mode. Full-access keys are refused. */
export const validKey = (key, mode) =>
  new RegExp(`^rk_${mode === "live" ? "live" : "test"}_[A-Za-z0-9]+$`).test(
    key,
  );
export const validWebhookSecret = (secret) =>
  /^whsec_[A-Za-z0-9+/=_-]{16,}$/.test(secret);

/**
 * One Stripe request. Resolves with the HTTP status and body, and throws only when the
 * outcome is unknown (network failure, timeout or unreadable response).
 */
export async function stripeRequest(
  path,
  { key, body, idempotencyKey, request = fetch },
) {
  const headers = {
    Authorization: `Bearer ${key}`,
    "Stripe-Version": STRIPE_VERSION,
  };
  if (body) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await request(`https://api.stripe.com${path}`, {
    method: body ? "POST" : "GET",
    headers,
    body,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  return { status: response.status, data: await response.json() };
}

/**
 * Checks a Stripe-Signature header against the raw, unparsed body.
 * Unknown entries are ignored, as Stripe asks, and only v1 signatures count.
 */
export async function verifySignature(
  raw,
  header,
  secret,
  { now = Date.now(), tolerance = 300 } = {},
) {
  if (typeof header !== "string" || header.length > 4096 || !secret)
    return false;
  let timestamp = "";
  const signatures = [];
  for (const entry of header.split(",")) {
    const at = entry.indexOf("=");
    const name = entry.slice(0, at).trim();
    const value = entry.slice(at + 1).trim();
    if (name === "t") timestamp = value;
    if (name === "v1" && /^[0-9a-f]{64}$/.test(value)) signatures.push(value);
  }
  if (!/^\d{1,12}$/.test(timestamp) || !signatures.length) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > tolerance) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const prefix = encoder.encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.length + raw.length);
  signed.set(prefix);
  signed.set(raw, prefix.length);
  // subtle.verify compares in constant time.
  for (const signature of signatures) {
    const bytes = Uint8Array.from(signature.match(/../g), (h) =>
      parseInt(h, 16),
    );
    if (await crypto.subtle.verify("HMAC", key, bytes, signed)) return true;
  }
  return false;
}

/** Reads a request body without ever buffering more than `limit` bytes. Null if larger. */
export async function readBody(req, limit) {
  if (Number(req.headers.get("content-length") || 0) > limit) return null;
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }
  return bytes;
}
