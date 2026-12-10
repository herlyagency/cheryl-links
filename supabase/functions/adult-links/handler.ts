import { verifyTurnstile } from "../_shared/turnstile.js";

// Only visitors who tap an 18+ button and confirm their age reach this endpoint,
// so the daily cap sits far above real use and mainly protects the free tier.
export const LIMITS = { unlocksPerDay: 20000 };

/**
 * Returns the addresses of the visible 18+ links after a Cloudflare Turnstile check.
 * Every visitor goes through the same check; nothing here looks at who is asking.
 */
export function createUnlocker({
  supabase,
  turnstileSecret,
  origins,
}: {
  supabase: any;
  turnstileSecret: string;
  origins: string[];
}) {
  return async (req: Request) => {
    const origin = req.headers.get("origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": origins.includes(origin) ? origin : "null",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      Vary: "Origin",
      "Cache-Control": "no-store",
      "Access-Control-Max-Age": "3600",
    };
    const respond = (status: number, data: unknown = {}) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    if (!origins.includes(origin)) return respond(403);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return respond(405);
    if (!turnstileSecret)
      return respond(503, { error: "Age gate is not configured" });
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return respond(415);
    const length = Number(req.headers.get("content-length") || NaN);
    if (!Number.isFinite(length)) return respond(411);
    if (length > 4096) return respond(413);
    try {
      const text = await req.text();
      if (text.length > 4096) return respond(413);
      const data = JSON.parse(text);
      if (
        !data ||
        typeof data.token !== "string" ||
        !data.token ||
        data.token.length > 2048
      )
        return respond(400);
      const { data: allowed, error: budgetError } = await supabase.rpc(
        "take_budget",
        {
          p_key: "age-gate-unlocks",
          p_bucket: new Date().toISOString().slice(0, 10) + "T00:00:00Z",
          p_limit: LIMITS.unlocksPerDay,
        },
      );
      if (budgetError) return respond(503);
      if (allowed !== true) return respond(429);
      const verdict = await verifyTurnstile(
        data.token,
        turnstileSecret,
        origins,
      );
      if (verdict === "unavailable") return respond(503);
      if (verdict !== "ok") return respond(403);
      const { data: links, error } = await supabase.rpc("get_gated_links");
      if (error) return respond(503);
      return respond(200, { links: Array.isArray(links) ? links : [] });
    } catch {
      return respond(503, { error: "Age gate unavailable" });
    }
  };
}
