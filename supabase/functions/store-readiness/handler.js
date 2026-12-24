import {
  stripeRequest,
  validKey,
  validWebhookSecret,
} from "../_shared/stripe.js";

/**
 * Tells the owner what is still missing for one mode. Read-only, and it only ever reports
 * whether a secret is present and well formed, never any part of its value.
 */
export function readinessHandler({
  cors,
  isOwner,
  secrets,
  turnstileSecret,
  request = fetch,
}) {
  return async (req) => {
    const headers = cors(req);
    const reply = (data, status = 200) =>
      Response.json(data, { status, headers });
    if (req.method === "OPTIONS") return new Response(null, { headers });
    if (req.method !== "POST") return reply({}, 405);
    try {
      if (!(await isOwner(req))) return reply({}, 403);
      const { mode } = await req.json().catch(() => ({}));
      if (mode !== "test" && mode !== "live") return reply({}, 400);
      const { key, webhook } = secrets[mode];
      const result = {
        mode,
        key: !key ? "missing" : validKey(key, mode) ? "ok" : "invalid",
        webhook: !webhook
          ? "missing"
          : validWebhookSecret(webhook)
            ? "ok"
            : "invalid",
        turnstile: mode === "test" || Boolean(turnstileSecret),
        tax: "unknown",
        registrations: null,
      };
      if (result.key !== "ok") return reply(result);
      try {
        const [settings, list] = await Promise.all([
          stripeRequest("/v1/tax/settings", { key, request }),
          stripeRequest("/v1/tax/registrations?status=active&limit=100", {
            key,
            request,
          }),
        ]);
        const live = mode === "live";
        if (settings.status === 200 && settings.data.livemode === live)
          result.tax =
            settings.data.status === "active" ? "active" : "incomplete";
        if (list.status === 200 && Array.isArray(list.data.data))
          result.registrations = list.data.data
            .filter((r) => r.livemode === live && /^[A-Z]{2}$/.test(r.country))
            .map((r) => {
              const state =
                r.country_options?.[r.country.toLowerCase()]?.state ||
                r.country_options?.[r.country.toLowerCase()]?.province_standard
                  ?.province;
              return /^[A-Z]{2}$/.test(state)
                ? `${r.country}-${state}`
                : r.country;
            });
      } catch {
        // Leave tax as unknown. Never reflect Stripe's response.
      }
      return reply(result);
    } catch {
      return reply({}, 503);
    }
  };
}
