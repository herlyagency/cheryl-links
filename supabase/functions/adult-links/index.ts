import { createClient } from "npm:@supabase/supabase-js@2.117.3";
import { createUnlocker } from "./handler.ts";
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
Deno.serve(
  createUnlocker({
    supabase,
    turnstileSecret: Deno.env.get("TURNSTILE_SECRET_KEY") || "",
    origins: (
      Deno.env.get("ALLOWED_ORIGINS") ||
      "https://cherylxxw.com,https://www.cherylxxw.com"
    )
      .split(",")
      .map((s) => s.trim()),
  }),
);
