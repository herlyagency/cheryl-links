import { cors, isOwner } from "../_shared/owner.ts";
import { storeSecrets } from "../_shared/stripe.js";
import { readinessHandler } from "./handler.js";

Deno.serve(
  readinessHandler({
    cors,
    isOwner,
    secrets: storeSecrets((name: string) => Deno.env.get(name)),
    turnstileSecret: Deno.env.get("TURNSTILE_SECRET_KEY") || "",
  }),
);
