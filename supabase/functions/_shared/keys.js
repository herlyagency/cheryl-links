const NAMES = {
  secret: ["SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"],
  publishable: ["SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"],
};

/**
 * The key Supabase gives every Edge Function. Current projects provide a JSON object of named
 * keys. Older ones only have the single legacy key, which Supabase is retiring, so it comes
 * second. Throws when neither exists rather than continuing without one.
 */
export function projectKey(read, kind) {
  const [current, legacy] = NAMES[kind];
  let key;
  try {
    key = JSON.parse(read(current) || "{}")?.default;
  } catch {
    // Fall through to the legacy key. Never echo the value.
  }
  if (typeof key !== "string" || !key) key = read(legacy);
  if (!key) throw Error(`Missing ${current}`);
  return key;
}
