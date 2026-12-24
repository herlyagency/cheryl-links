import { service } from "../_shared/owner.ts";
import { storeSecrets } from "../_shared/stripe.js";
import { webhookHandler } from "./handler.js";

Deno.serve(
  webhookHandler({
    supabase: service(),
    secrets: storeSecrets((name: string) => Deno.env.get(name)),
  }),
);
