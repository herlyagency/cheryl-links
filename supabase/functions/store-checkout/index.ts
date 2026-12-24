import { cors, isOwner, service } from "../_shared/owner.ts";
import { storeSecrets } from "../_shared/stripe.js";
import { checkoutHandler } from "./handler.js";

Deno.serve(
  checkoutHandler({
    supabase: service(),
    cors,
    isOwner,
    origins: (
      Deno.env.get("ALLOWED_ORIGINS") ||
      "https://cherylxxw.com,https://www.cherylxxw.com"
    )
      .split(",")
      .map((s) => s.trim()),
    secrets: storeSecrets((name: string) => Deno.env.get(name)),
    turnstileSecret: Deno.env.get("TURNSTILE_SECRET_KEY") || "",
  }),
);
