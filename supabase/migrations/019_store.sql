-- Only the teaser flag belongs in the site snapshot. Older documents omit it.
alter table public.site_drafts add constraint draft_store_teaser_boolean
  check (jsonb_typeof(config #> '{profile,storeTeaser}') = 'boolean');
alter table public.site_published add constraint published_store_teaser_boolean
  check (jsonb_typeof(config #> '{profile,storeTeaser}') = 'boolean');

-- Private working catalog. No relationship to get_public_site or publish_site.
-- A test price ID is an untrusted draft reference, never a price or proof of verification.
create table public.store_products (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('photo', 'poster')),
  title text not null check (
    char_length(title) between 1 and 80 and title = btrim(title)
    and title ~ '[^[:space:]]' and title !~ '[[:cntrl:]]'
  ),
  test_price_id text unique check (test_price_id ~ '^price_[a-zA-Z0-9]{1,100}$')
);
alter table public.store_products enable row level security;
revoke all on public.store_products from public, anon, authenticated;
grant select, delete, insert (kind, title, test_price_id), update (kind, title, test_price_id)
  on public.store_products to authenticated;
create policy owner_manage_products on public.store_products
  for all to authenticated using (public.is_owner()) with check (public.is_owner());
