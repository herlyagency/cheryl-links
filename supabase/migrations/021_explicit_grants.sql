-- Newer Supabase projects no longer let browser roles use new functions automatically.
-- Saving a page draft or a product runs these two checks as the signed-in owner, so that role
-- needs them. Visitors and Edge Functions never do. On older projects this only removes access.
revoke all on function public.valid_destination(text, boolean), public.validate_config(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.valid_destination(text, boolean), public.validate_config(jsonb)
  to authenticated;
