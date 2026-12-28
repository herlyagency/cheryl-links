-- Each size keeps its own product ID, reservations and stock.
alter table public.store_products
  add column print_group uuid not null default gen_random_uuid(),
  add column size_label text check (char_length(size_label) between 1 and 32
    and btrim(size_label) = size_label and size_label !~ '[[:cntrl:]]'),
  add column print_cost_cents int check (print_cost_cents between 0 and 1000000);

create unique index store_print_sizes on public.store_products
  (print_group, lower(regexp_replace(replace(coalesce(size_label, ''), '×', 'x'), '[[:space:]]', '', 'g')));

grant insert (print_group, size_label, print_cost_cents),
  update (size_label, print_cost_cents) on public.store_products to authenticated;

-- Keep existing IDs and quantities. Larger and smaller editions never share stock.
update public.store_products set size_label = '18 × 24 in'
where kind = 'poster' and listed;

insert into public.store_products (kind,title,print_group,size_label,image_url,description)
select kind,title,print_group,'8 × 10 in',image_url,
  btrim(regexp_replace(description, '18[[:space:]]*[x×][[:space:]]*24[[:space:]]*inches[[:space:]]*[.]?', '', 'gi'))
from public.store_products where kind = 'poster' and listed;

-- Null means unquoted, including orders placed before this migration.
alter table public.store_orders add column print_cost_cents int;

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
        'id', p.id, 'print_group', p.print_group, 'size_label', p.size_label,
        'kind', p.kind, 'title', p.title, 'description', p.description,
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

create or replace function public.reserve_store_order(p_request_key uuid, p_product uuid, p_livemode boolean, p_origin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.store_settings; p public.store_products; o public.store_orders; stale uuid;
begin
  -- Two copies of the same request wait for each other instead of taking two posters.
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text, 0));
  select * into o from public.store_orders where request_key = p_request_key;
  if found then
    if o.product_id is distinct from p_product or o.livemode <> p_livemode or o.terms->>'origin' <> p_origin then
      return jsonb_build_object('error', 'conflict');
    end if;
    return to_jsonb(o);
  end if;

  select * into s from public.store_settings where id = 1 for share;
  if public.store_mode() <> (case when p_livemode then 'live' else 'test' end) then
    return jsonb_build_object('error', 'closed');
  end if;

  -- A checkout that never reached Stripe sends no expiry event. Once its time is up, no
  -- session made from it can still be open, so its copy can go back on sale.
  for stale in
    select id from public.store_orders
    where status = 'pending' and stripe_session_id is null and expires_at < now() - interval '10 minutes'
    order by id for update skip locked
  loop
    update public.store_orders set status = 'expired' where id = stale;
    perform public.return_store_stock(stale);
  end loop;

  update public.store_products set stock = stock - 1
  where id = p_product and listed and price_cents is not null and stock > 0
    and (not p_livemode or image_url is not null)
  returning * into p;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;

  insert into public.store_orders
    (request_key, livemode, product_id, kind, title, print_cost_cents, unit_cents, shipping_cents, charity_cents, expires_at, terms)
  values (
    p_request_key, p_livemode, p.id, p.kind, concat_ws(' · ', p.title, p.size_label),
    p.print_cost_cents, p.price_cents, s.shipping_cents,
    round(p.price_cents * s.charity_bps / 10000.0),
    -- Stripe's shortest hold is 30 minutes. The extra five leave room for a retry.
    date_trunc('second', now()) + interval '35 minutes',
    jsonb_build_object('origin', p_origin, 'tax_behavior', s.tax_behavior, 'tax_code', s.tax_code,
      'countries', to_jsonb(s.ship_countries), 'image', p.image_url, 'charity_bps', s.charity_bps)
  ) returning * into o;
  return to_jsonb(o);
end $$;
