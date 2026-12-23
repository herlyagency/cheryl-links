import { cors, isOwner } from "../_shared/owner.ts";
import { catalogHandler } from "./handler.js";

Deno.serve(
  catalogHandler({
    cors,
    isOwner,
    readKey: () => Deno.env.get("STRIPE_TEST_RESTRICTED_KEY"),
  }),
);
