import { verifyEntry } from "./verify.js";

Deno.serve((request) =>
  verifyEntry(
    request,
    Deno.env.get("TURNSTILE_SECRET_KEY"),
    "6d4cf10c4ae8e41cece1ab5c72dc53cffced641e979c2c5e61b933f6f9d7056a",
  ),
);
