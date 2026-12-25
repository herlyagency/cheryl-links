-- Return the sellable count only for listed prints. Existing reservations already reduce stock.
create or replace function public.get_store() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.store_settings; open_mode text := public.store_mode();
begin
  if open_mode = 'off' or (open_mode = 'test' and not public.is_owner()) then return null; end if;
  select * into s from public.store_settings where id = 1;
  return jsonb_build_object(
    'mode', s.mode, 'currency', 'usd', 'shipping_cents', s.shipping_cents,
    'tax_behavior', s.tax_behavior, 'ship_countries', to_jsonb(s.ship_countries),
    'support_email', s.support_email, 'returns_policy', s.returns_policy,
    'charity', case when s.charity_public then jsonb_build_object('name', s.charity_name, 'bps', s.charity_bps) end,
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'title', p.title, 'description', p.description,
        'price_cents', p.price_cents, 'image_url', p.image_url,
        'remaining', case when s.mode = 'test' or p.image_url is not null then p.stock end,
        'status', case
          when s.mode = 'live' and p.image_url is null then 'coming_soon'
          when p.stock > 0 then 'available' else 'sold_out' end
      ) order by p.title, p.id), '[]'::jsonb)
      from public.store_products p where p.listed and p.price_cents is not null
    )
  );
end $$;
